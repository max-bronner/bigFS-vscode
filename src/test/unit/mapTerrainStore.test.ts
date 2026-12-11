import * as assert from 'assert';
import * as v8 from 'v8';
import { diffTerrain, toPassabilityView } from '../../features/map/terrainSync';
import * as vm from 'vm';
import { BLEND_TILE_VERSIONS, getBlendLayout } from '../../formats/map/mapBlendTiles';
import { applyMapEdit, type MapEdit } from '../../formats/map/mapEdit';
import { findChunk, parseMap, spliceMapMany, writeMap, type MapFile } from '../../formats/map/mapFile';
import {
  applyTerrainPatch,
  BLOCK_CELLS,
  findChangedRect,
  isPlaneSet,
  readMapTerrain,
  readTerrainRect,
  TERRAIN_PLANES,
  writeBlendTileData,
  writeHeightMapData,
  type MapTerrain,
} from '../../formats/map/mapTerrain';
import { getMapTerrain, toTerrainPatch, withTerrain } from '../../formats/map/mapTerrainEdit';
import { recomputeCliffPlane } from '../../webview/map/brush/passabilityPaint';
import { buildMap } from './mapSynth';

const createRandom = (seed: number) => () => {
  seed = (seed * 1103515245 + 12345) >>> 0;
  return seed >>> 8;
};

interface TerrainBodyOptions {
  width: number;
  height: number;
  heightVersion?: number;
  blendVersion?: number;
  heights?: ArrayLike<number>;
  isRuleCliffPlane?: boolean;
  seed?: number;
}

const CLIFF_RAW = 250.88;

const buildTerrainBody = (options: TerrainBodyOptions): Uint8Array => {
  const { width, height, heightVersion = 5, blendVersion = 18, seed = 7 } = options;
  const random = createRandom(seed);
  const cells = width * height;
  const sampleBytes = heightVersion >= 5 ? 2 : 1;
  const heights = options.heights ?? Uint16Array.from({ length: cells }, () => random() % (sampleBytes === 2 ? 600 : 256));
  const layout = getBlendLayout(blendVersion)!;
  const stride = Math.ceil(width / 8);
  const planeBytes = stride * height;
  const indexBytes = layout.cellBytes === 8 ? 2 : 4;
  const heightPayload = 28 + cells * sampleBytes;
  const tail = Uint8Array.from([4, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const blendPayload = 4 + cells * layout.cellBytes + layout.planes * planeBytes + tail.length;
  const header = [...'CkMp'].map((char) => char.charCodeAt(0));
  const names = ['HeightMapData', 'BlendTileData'];
  const nameBytes = names.reduce((sum, name) => sum + 1 + name.length + 4, 4);
  const body = new Uint8Array(4 + nameBytes + 10 + heightPayload + 10 + blendPayload);
  const view = new DataView(body.buffer);
  let at = 0;

  body.set(header);
  at = 4;
  view.setUint32(at, names.length, true);
  at += 4;
  names.forEach((name, index) => {
    body[at++] = name.length;
    body.set([...name].map((char) => char.charCodeAt(0)), at);
    at += name.length;
    view.setUint32(at, index + 1, true);
    at += 4;
  });

  const chunkHeader = (name: number, version: number, length: number) => {
    view.setUint32(at, name, true);
    view.setUint16(at + 4, version, true);
    view.setUint32(at + 6, length, true);
    at += 10;
  };

  chunkHeader(1, heightVersion, heightPayload);
  for (const value of [width, height, 0, 1, width, height, cells]) {
    view.setUint32(at, value, true);
    at += 4;
  }
  for (let index = 0; index < cells; index++) {
    if (sampleBytes === 2) {
      view.setUint16(at + index * 2, heights[index], true);
    } else {
      body[at + index] = heights[index];
    }
  }
  at += cells * sampleBytes;

  chunkHeader(2, blendVersion, blendPayload);
  view.setUint32(at, cells, true);
  at += 4;
  for (let index = 0; index < cells; index++) {
    view.setUint16(at + index * 2, random() & 0xffff, true);
  }
  at += cells * 2;
  for (let array = 0; array < 3; array++) {
    for (let index = 0; index < cells; index++) {
      if (indexBytes === 2) {
        view.setUint16(at + index * 2, random() & 0xffff, true);
      } else {
        view.setUint32(at + index * 4, random() * 300, true);
      }
    }
    at += cells * indexBytes;
  }

  const planesAt = at;

  for (let byte = 0; byte < layout.planes * planeBytes + (layout.cellBytes === 15 ? cells : 0); byte++) {
    body[at + byte] = random() & 0xff;
  }
  if (options.isRuleCliffPlane) {
    const sample = (x: number, y: number) => heights[y * width + x];

    body.fill(0, planesAt, planesAt + planeBytes);
    for (let y = 0; y < height - 1; y++) {
      for (let x = 0; x < width - 1; x++) {
        const corners = [sample(x, y), sample(x + 1, y), sample(x + 1, y + 1), sample(x, y + 1)];

        if (Math.max(...corners) - Math.min(...corners) > CLIFF_RAW) {
          body[planesAt + y * stride + (x >> 3)] |= 1 << (x & 7);
        }
      }
    }
  }
  at += layout.planes * planeBytes + (layout.cellBytes === 15 ? cells : 0);
  body.set(tail, at);
  return body;
};

const payloadOf = (map: MapFile, name: string) => {
  const chunk = findChunk(map.chunks, name)!;

  return map.body.slice(chunk.start, chunk.end);
};

const readTerrain = (map: MapFile): MapTerrain =>
  readMapTerrain(map.body, findChunk(map.chunks, 'HeightMapData')!, findChunk(map.chunks, 'BlendTileData'));

const heightPatch = (x: number, y: number, width: number, height: number, value: number): MapEdit => ({
  kind: 'terrainPatch',
  rect: { x, y, width, height },
  heights: new Array<number>(width * height).fill(value),
});

suite('Map terrain store', () => {
  for (const version of BLEND_TILE_VERSIONS) {
    test(`BlendTileData version ${version} and HeightMapData write back byte for byte`, () => {
      const map = parseMap(buildTerrainBody({ width: 13, height: 9, blendVersion: version, seed: version }));
      const terrain = readTerrain(map);

      assert.deepStrictEqual(map.problems, []);
      assert.deepStrictEqual(writeHeightMapData(terrain), payloadOf(map, 'HeightMapData'));
      assert.deepStrictEqual(writeBlendTileData(terrain), payloadOf(map, 'BlendTileData'));
    });
  }

  test('one-byte height samples of version 4 write back as one byte', () => {
    const map = parseMap(buildTerrainBody({ width: 70, height: 66, heightVersion: 4, blendVersion: 9 }));
    const terrain = readTerrain(map);

    assert.strictEqual(terrain.sampleBytes, 1);
    assert.deepStrictEqual(writeHeightMapData(terrain), payloadOf(map, 'HeightMapData'));
    assert.throws(() => applyTerrainPatch(terrain, { rect: { x: 0, y: 0, width: 1, height: 1 }, heights: [256] }), /0 to 255/);
  });

  test('a map of BlendTileData version 8, whose impassable plane the game ignores, refuses a terrain edit', () => {
    const map = parseMap(buildTerrainBody({ width: 9, height: 5, blendVersion: 8 }));

    assert.throws(() => applyTerrainPatch(readTerrain(map), { rect: { x: 0, y: 0, width: 1, height: 1 }, heights: [10] }), /Map version too old to edit terrain/);
  });

  test("a map's planes reach its page, and a patch of them comes back to the page after an undo", () => {
    const map = parseMap(buildTerrainBody({ width: 9, height: 5 }));
    const passability = toPassabilityView(map)!;
    const painted = applyMapEdit(map, { kind: 'terrainPatch', rect: { x: 0, y: 0, width: 2, height: 1 }, planes: [0b10001, 0b10001], planeMask: 0b10001 });
    const forward = diffTerrain(map, painted)!;
    const back = diffTerrain(painted, map)!;

    assert.strictEqual(passability.version, 18);
    assert.strictEqual(passability.flags.length, 45);
    assert.deepStrictEqual([forward.flags![0] & 0b10001, forward.flags![1] & 0b10001], [0b10001, 0b10001]);
    assert.deepStrictEqual([back.flags![0], back.flags![1]], [passability.flags[0], passability.flags[1]]);
    assert.strictEqual(forward.flammability!.length, forward.heights.length);
  });

  test('an unedited version 18 map spanning several blocks saves byte for byte through the store', () => {
    const bytes = buildTerrainBody({ width: 150, height: 131 });
    const map = parseMap(bytes);

    assert.strictEqual(getMapTerrain(map).blocks.length, 3 * 3);
    assert.deepStrictEqual(writeMap(withTerrain(map, getMapTerrain(map))), bytes);
    assert.deepStrictEqual(writeMap(map), bytes);
  });

  test('a patch changes only the terrain chunks, and patching the old values back restores the bytes', () => {
    const width = 100;
    const height = 90;
    const random = createRandom(3);
    const heights = Uint16Array.from({ length: width * height }, () => 1000 + (random() % 500));
    const bytes = buildTerrainBody({ width, height, heights, isRuleCliffPlane: true });
    const map = parseMap(bytes);
    const before = readTerrainRect(getMapTerrain(map), { x: 60, y: 50, width: 10, height: 20 });
    const edited = applyMapEdit(map, heightPatch(60, 50, 10, 20, 2000));
    const saved = writeMap(edited);

    assert.notDeepStrictEqual(saved, bytes);
    assert.strictEqual(saved.length, bytes.length);
    assert.deepStrictEqual(writeMap(map), bytes);
    assert.strictEqual(parseMap(saved).heights!.samples[55 * width + 65], 2000);
    assert.strictEqual(edited.heights!.samples[55 * width + 65], 2000);

    const restored = applyMapEdit(edited, { kind: 'terrainPatch', rect: before.rect, heights: before.heights });

    assert.deepStrictEqual(writeMap(restored), bytes);
  });

  test('a patch copies only the blocks it changes', () => {
    const map = parseMap(buildTerrainBody({ width: 200, height: 200, isRuleCliffPlane: true }));
    const terrain = getMapTerrain(map);
    const after = applyTerrainPatch(terrain, { rect: { x: 70, y: 10, width: 4, height: 4 }, heights: new Array(16).fill(9) });
    const shared = after.blocks.filter((block, index) => block === terrain.blocks[index]).length;

    assert.strictEqual(shared, after.blocks.length - 1);
    assert.deepStrictEqual(findChangedRect(terrain, after), { x: BLOCK_CELLS, y: 0, width: BLOCK_CELLS, height: BLOCK_CELLS });
    assert.strictEqual(findChangedRect(terrain, terrain), undefined);
    assert.strictEqual(applyTerrainPatch(terrain, { rect: { x: 0, y: 0, width: 1, height: 1 }, heights: [readTerrainRect(terrain, { x: 0, y: 0, width: 1, height: 1 }).heights[0]] }), terrain);
  });

  test('the impassable plane follows the 9.8 rule: set just above it, clear just below', () => {
    const flat = new Uint16Array(16).fill(1000);
    const map = parseMap(buildTerrainBody({ width: 4, height: 4, heights: flat, isRuleCliffPlane: true }));
    const terrain = getMapTerrain(map);
    const below = applyTerrainPatch(terrain, { rect: { x: 1, y: 1, width: 1, height: 1 }, heights: [1250] });
    const above = applyTerrainPatch(terrain, { rect: { x: 1, y: 1, width: 1, height: 1 }, heights: [1251] });
    const cells = [[0, 0], [1, 0], [0, 1], [1, 1]];

    for (const [x, y] of cells) {
      assert.strictEqual(isPlaneSet(below, TERRAIN_PLANES.impassable, x, y), false, `below at ${x},${y}`);
      assert.strictEqual(isPlaneSet(above, TERRAIN_PLANES.impassable, x, y), true, `above at ${x},${y}`);
    }
    assert.strictEqual(isPlaneSet(above, TERRAIN_PLANES.impassable, 2, 2), false);
    assert.strictEqual(isPlaneSet(applyTerrainPatch(above, { rect: { x: 1, y: 1, width: 1, height: 1 }, heights: [1000] }), 0, 0, 0), false);
  });

  test("a patch's own cliff slope decides which cells turn impassable, and 0 turns none", () => {
    const terrain = getMapTerrain(parseMap(buildTerrainBody({ width: 4, height: 4, heights: new Uint16Array(16).fill(1000), isRuleCliffPlane: true })));
    const isCliff = (height: number, cliffRange: number) =>
      isPlaneSet(applyTerrainPatch(terrain, toTerrainPatch({ rect: { x: 1, y: 1, width: 1, height: 1 }, heights: [height], cliffRange })), TERRAIN_PLANES.impassable, 1, 1);

    assert.strictEqual(isCliff(1251, 20), false);
    assert.strictEqual(isCliff(1200, 5), true);
    assert.strictEqual(isCliff(1251, 0), false);
  });

  test('a height change keeps the impassable plane of cells whose slope stays on the same side of the rule', () => {
    const body = buildTerrainBody({ width: 4, height: 4, heights: new Uint16Array(16).fill(1000), isRuleCliffPlane: true });
    const map = parseMap(body);
    const painted = applyTerrainPatch(getMapTerrain(map), { rect: { x: 0, y: 0, width: 1, height: 1 }, planes: [1], planeMask: 1 });
    const saved = parseMap(writeMap(withTerrain(map, painted)));
    const nudged = applyTerrainPatch(getMapTerrain(saved), { rect: { x: 1, y: 1, width: 1, height: 1 }, heights: [1100] });

    assert.strictEqual(isPlaneSet(nudged, 0, 0, 0), true);
    assert.strictEqual(isPlaneSet(nudged, 0, 1, 1), false);
  });

  test("a stroke whose dabs cross the 9.8 rule and come back leaves the page's plane as the editor's patch leaves it", () => {
    const width = 6;
    const height = 6;
    const start = new Uint16Array(width * height).fill(1000);
    const terrain = getMapTerrain(parseMap(buildTerrainBody({ width, height, heights: start, isRuleCliffPlane: true })));
    const startFlags = new Uint8Array(width * height);
    const flags = startFlags.slice();
    const samples = start.slice();
    const at = 2 * width + 2;
    const rect = { x: 2, y: 2, width: 1, height: 1 };

    for (const sample of [1300, 1100]) {
      samples[at] = sample;
      recomputeCliffPlane(start, startFlags, samples, flags, width, height, rect, 10 / 256);
    }

    const saved = applyTerrainPatch(terrain, { rect, heights: [samples[at]] });

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        assert.strictEqual((flags[y * width + x] & 1) === 1, isPlaneSet(saved, TERRAIN_PLANES.impassable, x, y), `cell ${x},${y}`);
      }
    }
  });

  test('a hand-painted impassable plane outlasts a height change', () => {
    const map = parseMap(buildTerrainBody({ width: 4, height: 4, heights: new Uint16Array(16).fill(1000), isRuleCliffPlane: true }));
    const painted = applyTerrainPatch(getMapTerrain(map), {
      rect: { x: 0, y: 0, width: 2, height: 1 },
      planes: [0, 1],
      planeMask: 1 << TERRAIN_PLANES.impassable,
    });
    const raised = applyTerrainPatch(painted, { rect: { x: 1, y: 1, width: 1, height: 1 }, heights: [1500] });

    assert.strictEqual(isPlaneSet(raised, 0, 0, 0), false, 'painted passable stays passable');
    assert.strictEqual(isPlaneSet(raised, 0, 1, 0), true);
    assert.strictEqual(isPlaneSet(raised, 0, 1, 1), true, 'unpainted cells follow the rule');

    const flattened = applyTerrainPatch(raised, { rect: { x: 1, y: 1, width: 1, height: 1 }, heights: [1000] });

    assert.strictEqual(isPlaneSet(flattened, 0, 1, 0), true, 'painted impassable stays impassable');
    assert.strictEqual(isPlaneSet(flattened, 0, 1, 1), false);
  });

  test('planes and flammability are written where the version keeps them', () => {
    const map = parseMap(buildTerrainBody({ width: 9, height: 3, blendVersion: 16 }));
    const patched = withTerrain(
      map,
      applyTerrainPatch(getMapTerrain(map), {
        rect: { x: 8, y: 2, width: 1, height: 1 },
        planes: [0b10000],
        planeMask: 0b11000,
        flammability: [3],
      }),
    );
    const reread = readTerrain(parseMap(writeMap(patched)));

    assert.strictEqual(isPlaneSet(reread, TERRAIN_PLANES.extraPassable, 8, 2), true);
    assert.strictEqual(isPlaneSet(reread, TERRAIN_PLANES.notTaintable, 8, 2), false);
    assert.strictEqual(reread.blocks[0].flammability![2 * 9 + 8], 3);
    assert.throws(
      () => applyTerrainPatch(getMapTerrain(map), { rect: { x: 0, y: 0, width: 1, height: 1 }, planes: [32], planeMask: 32 }),
      /plane mask/,
    );
    const old = parseMap(buildTerrainBody({ width: 9, height: 3, blendVersion: 15 }));

    assert.throws(
      () => applyTerrainPatch(getMapTerrain(old), { rect: { x: 0, y: 0, width: 1, height: 1 }, flammability: [1] }),
      /no flammability/,
    );
  });

  test('a patch that does not fit is refused with a message', () => {
    const terrain = getMapTerrain(parseMap(buildTerrainBody({ width: 8, height: 8 })));
    const refusals: [unknown, RegExp][] = [
      [{ rect: { x: 7, y: 0, width: 2, height: 1 }, heights: [1, 2] }, /not inside/],
      [{ rect: { x: -1, y: 0, width: 1, height: 1 }, heights: [1] }, /not inside/],
      [{ rect: { x: 0, y: 0, width: 1.5, height: 1 }, heights: [1] }, /not inside/],
      [{ rect: undefined, heights: [1] }, /not inside/],
      [{ rect: { x: 0, y: 0, width: 2, height: 1 }, heights: [1] }, /needs 2 heights/],
      [{ rect: { x: 0, y: 0, width: 1, height: 1 }, heights: [70000] }, /0 to 65535/],
      [{ rect: { x: 0, y: 0, width: 1, height: 1 }, heights: [Number.NaN] }, /0 to 65535/],
      [{ rect: { x: 0, y: 0, width: 1, height: 1 }, heights: 'x' }, /needs 1 heights/],
    ];

    for (const [patch, message] of refusals) {
      assert.throws(() => applyTerrainPatch(terrain, patch as never), message);
    }
  });

  test('a cell may not be given a tile, blend record or cliff record the map lacks', () => {
    const terrain = getMapTerrain(parseMap(buildTerrainBody({ width: 8, height: 8 })));
    const rect = { x: 2, y: 3, width: 2, height: 1 };
    const record = { tile: 0, horizontal: true, vertical: false, rightDiagonal: false, leftDiagonal: false, inverted: false, longDiagonal: 0, customEdgeClass: -1 };
    const refusals: [unknown, RegExp][] = [
      [{ rect, blends: [1000, 0] }, /blend record 1000, the map holds 0/],
      [{ rect, extraBlends: [0, 1] }, /blend record 1, the map holds 0/],
      [{ rect, tiles: [0xfff0, 0] }, /tile 16380, the map's textures hold 4/],
      [{ rect, tiles: [16, 0] }, /tile 4, the map's textures hold 4/],
      [{ rect, cliffs: [1000, 0] }, /cliff record 1000, the map holds 0/],
      [{ rect, blends: [2, 0], blendRecords: { from: 0, records: [record] } }, /blend record 2, the map holds 1/],
    ];

    for (const [patch, message] of refusals) {
      assert.throws(() => applyTerrainPatch(terrain, patch as never), message);
    }

    const kept = readTerrainRect(terrain, rect);
    const added = applyTerrainPatch(terrain, { rect, tiles: [15, 3], blends: [1, 0], cliffs: [0, 0], blendRecords: { from: 0, records: [record] } });

    assert.deepStrictEqual([...readTerrainRect(added, rect).tiles!], [15, 3]);
    assert.doesNotThrow(() => applyTerrainPatch(terrain, { rect, tiles: kept.tiles!, blends: kept.blends!, cliffs: kept.cliffs! }));
  });

  test('a truncated terrain chunk fails with a message', () => {
    const map = parseMap(buildTerrainBody({ width: 8, height: 8 }));
    const heightMap = findChunk(map.chunks, 'HeightMapData')!;
    const blendTiles = findChunk(map.chunks, 'BlendTileData')!;

    assert.throws(() => readMapTerrain(map.body, { ...heightMap, end: heightMap.end - 1 }), /samples need/);
    assert.throws(() => readMapTerrain(map.body, { ...heightMap, end: heightMap.start + 8 }), /header need/);
    assert.throws(() => readMapTerrain(map.body, heightMap, { ...blendTiles, end: blendTiles.start + 100 }), /cell arrays need/);
    assert.throws(() => readMapTerrain(map.body, heightMap, { ...blendTiles, version: 13 }), /not one this reader knows/);
  });

  test('an object edit after a terrain patch keeps the patch, and the patch reaches the saved map', () => {
    const map = parseMap(buildMap());
    const raised = applyMapEdit(map, heightPatch(0, 0, 3, 2, 77));
    const added = applyMapEdit(raised, { kind: 'objectAdd', template: 'GondorFarm', x: 5, y: 5 });
    const saved = parseMap(writeMap(added));

    assert.strictEqual(added.terrain, raised.terrain);
    assert.deepStrictEqual([...saved.heights!.samples], [77, 77, 77, 77, 77, 77]);
    assert.strictEqual(saved.objects.length, map.objects.length + 1);
    const both = applyMapEdit(map, {
      kind: 'batch',
      edits: [heightPatch(0, 0, 1, 1, 5), { kind: 'objectAdd', template: 'GondorFarm', x: 5, y: 5 }],
    });

    assert.strictEqual(both.heights!.samples[0], 5);
    assert.strictEqual(parseMap(writeMap(both)).objects.length, map.objects.length + 1);
  });

  test("a splice of a map whose terrain was edited does not read the body's stale terrain chunks again", () => {
    const raised = applyMapEdit(parseMap(buildMap()), heightPatch(0, 0, 3, 2, 77));
    const chunk = findChunk(raised.chunks, 'WorldInfo')!;
    const spliced = spliceMapMany(raised, [{ start: chunk.start, end: chunk.start, bytes: new Uint8Array(0) }]);

    assert.strictEqual(spliced.heights, raised.heights);
    assert.strictEqual(spliced.blendTiles, raised.blendTiles);
  });

  test('a typed array a page sent as a plain object is read as its values', () => {
    const map = parseMap(buildMap());
    const edited = applyMapEdit(map, {
      kind: 'terrainPatch',
      rect: { x: 0, y: 0, width: 2, height: 1 },
      heights: { 0: 4, 1: 6 } as unknown as number[],
    });

    assert.deepStrictEqual([...edited.heights!.samples].slice(0, 2), [4, 6]);
  });

  test('blend records added over several patches save as one patch adding them all does', () => {
    const map = parseMap(buildTerrainBody({ width: 8, height: 8 }));
    const record = (tile: number) => ({ tile, horizontal: true, vertical: false, rightDiagonal: false, leftDiagonal: false, inverted: false, longDiagonal: 0, customEdgeClass: -1 });
    const rect = { x: 0, y: 0, width: 2, height: 1 };
    const step = (on: MapFile, from: number, tiles: number[], blends: number[]) =>
      applyMapEdit(on, { kind: 'terrainPatch', rect, blends, blendRecords: { from, records: tiles.map(record) } });
    const stepwise = step(step(step(map, 0, [4], [1, 0]), 1, [8, 12], [2, 3]), 3, [16], [4, 3]);
    const once = step(map, 0, [4, 8, 12, 16], [4, 3]);

    assert.deepStrictEqual(writeMap(stepwise), writeMap(once));
    assert.deepStrictEqual(stepwise.blendTiles!.blendRecords.map((each) => each.tile), [4, 8, 12, 16]);
    const undone = diffTerrain(stepwise, step(step(map, 0, [4], [1, 0]), 1, [8, 12], [2, 3]));

    assert.deepStrictEqual(undone?.blendRecords, { from: 3, records: [] });
  });

  test('each patch adding blend records holds only those it added', function () {
    this.timeout(120000);
    v8.setFlagsFromString('--expose-gc');
    const collect = vm.runInNewContext('gc') as () => void;
    const measure = () => {
      collect();
      const usage = process.memoryUsage();

      return usage.heapUsed + usage.arrayBuffers;
    };
    const record = (tile: number) => ({ tile, horizontal: true, vertical: false, rightDiagonal: false, leftDiagonal: false, inverted: false, longDiagonal: 0, customEdgeClass: -1 });
    const rect = { x: 0, y: 0, width: 1, height: 1 };
    let map = applyMapEdit(parseMap(buildTerrainBody({ width: 64, height: 64 })), {
      kind: 'terrainPatch',
      rect,
      blends: [1],
      blendRecords: { from: 0, records: Array.from({ length: 100000 }, (_, at) => record(at % 16)) },
    });
    const steps: MapFile[] = [map];
    const base = measure();

    for (let stroke = 0; stroke < 200; stroke++) {
      const from = 100000 + stroke * 10;

      map = applyMapEdit(map, { kind: 'terrainPatch', rect, blends: [from + 1], blendRecords: { from, records: Array.from({ length: 10 }, () => record(4)) } });
      steps.push(map);
    }

    const growth = measure() - base;

    assert.ok(growth < 30 * 1024 * 1024, `grew ${(growth / 1048576).toFixed(1)} MB`);
    assert.strictEqual(map.blendTiles!.blendRecords.length, 102000);
    steps.length = 0;
  });

  test('200 patches of a 650 by 600 map stay under 100 MB above the map', function () {
    this.timeout(120000);
    v8.setFlagsFromString('--expose-gc');
    const collect = vm.runInNewContext('gc') as () => void;
    const measure = () => {
      collect();
      const usage = process.memoryUsage();

      return usage.heapUsed + usage.arrayBuffers;
    };
    let steps: MapFile[] = [parseMap(buildTerrainBody({ width: 650, height: 600 }))];

    getMapTerrain(steps[0]);
    const base = measure();
    const random = createRandom(11);

    for (let stroke = 0; stroke < 200; stroke++) {
      const size = 8 + (random() % 40);
      const x = random() % (650 - size);
      const y = random() % (600 - size);

      steps.push(applyMapEdit(steps[steps.length - 1], heightPatch(x, y, size, size, 500 + stroke)));
    }

    const growth = measure() - base;

    assert.strictEqual(steps.length, 201);
    assert.ok(growth < 100 * 1024 * 1024, `grew ${(growth / 1048576).toFixed(1)} MB`);
    steps = [];
  });
});
