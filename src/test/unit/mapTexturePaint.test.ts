import * as assert from 'assert';
import { diffTextureClasses } from '../../features/map/terrainSync';
import { resolveClassWidth } from '../../game/terrain/resolveClassWidth';
import { applyMapEdit } from '../../formats/map/mapEdit';
import { findChunk, parseMap, writeMap } from '../../formats/map/mapFile';
import { writeBlendTileData } from '../../formats/map/mapTerrain';
import { getMapTerrain } from '../../formats/map/mapTerrainEdit';
import {
  MAX_TEXTURE_CLASSES,
  addTextureClass,
  describeTextureBudgetRefusal,
  getClassWidth,
  readTextureClassList,
} from '../../formats/map/mapTextureClasses';
import { readTextureWidth } from '../../game/terrain/terrainTexture';
import { createTileLayout, getStampedTile } from '../../game/terrain/tileLayout';
import type { BrushFootprint } from '../../webview/map/brush/brushCore';
import { createTexturePaint, paintTextureCells } from '../../webview/map/brush/texturePaint';
import type { TerrainPatch } from '../../formats/map/mapTerrain';
import type { HeightsView, TerrainView } from '../../webview/map/protocol';
import { countTextureTiles, describeAddRefusal, formatTileBudget } from '../../webview/map/texturePicker';
import { buildBlendTilePayload, buildTerrainMap } from './mapSynth';
import type { SynthBlendTiles } from './mapSynth';

const GRASS = { firstTile: 0, tileCount: 4, width: 2, name: 'GrassA' };
const ROCK = { firstTile: 4, tileCount: 4, width: 2, name: 'RockB' };

const BLEND_TILES: SynthBlendTiles = {
  width: 4,
  height: 3,
  tiles: [0, 1, 4, 5, 2, 3, 6, 7, 0, 1, 4, 5],
  blends: [0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0],
  extraBlends: [0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0],
  cliffs: [0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0],
  classes: [GRASS, ROCK],
  blendRecords: [{ tile: 16, horizontal: true }, { tile: 20, vertical: true }],
  cliffRecords: [{ tile: 16, uvs: [0, 1, 0.5, 1, 0.5, 0.5, 0, 0.5] }],
};

const buildMap = (params: SynthBlendTiles = BLEND_TILES, version = 18) =>
  parseMap(buildTerrainMap(params.width, params.height, [], [{ name: 'BlendTileData', version, payload: buildBlendTilePayload(version, params) }]));

const oneTileClasses = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ firstTile: index, tileCount: 1, width: 1, name: `Type${index}` }));

const block = (x: number, y: number, width: number, height: number): BrushFootprint => ({
  rect: { x, y, width, height },
  weights: new Float32Array(width * height).fill(1),
});

suite('Map texture paint', () => {
  suite('stamped tiles', () => {
    test('a class lays its tiles as wallpaper on the grid, a quadrant per cell, the cell parity in the low bits', () => {
      assert.strictEqual(getStampedTile(ROCK, 0, 0), (4 << 2) | 0);
      assert.strictEqual(getStampedTile(ROCK, 1, 0), (4 << 2) | 1);
      assert.strictEqual(getStampedTile(ROCK, 0, 1), (4 << 2) | 2);
      assert.strictEqual(getStampedTile(ROCK, 2, 0), (5 << 2) | 0);
      assert.strictEqual(getStampedTile(ROCK, 0, 2), (6 << 2) | 0);
      assert.strictEqual(getStampedTile(ROCK, 3, 3), (7 << 2) | 3);
      assert.strictEqual(getStampedTile(ROCK, 4, 4), getStampedTile(ROCK, 0, 0));
      assert.strictEqual(getStampedTile(ROCK, 7, 5), getStampedTile(ROCK, 3, 1));
    });

    test('neighbouring stamped cells meet edge to edge in the texture, so the texture shows whole', () => {
      const layout = createTileLayout([GRASS, ROCK]);

      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          const cell = layout.getCell(getStampedTile(ROCK, x, y))!;
          const right = layout.getCell(getStampedTile(ROCK, x + 1, y))!;
          const up = layout.getCell(getStampedTile(ROCK, x, y + 1))!;

          assert.strictEqual(cell.textureClass, 1);
          assert.strictEqual(cell.uvX1Y1[0] % 1, right.uvXY[0]);
          assert.strictEqual(((cell.uvX1Y1[1] % 1) + 1) % 1, up.uvXY[1] % 1);
        }
      }
    });
  });

  suite('hard-edge paint', () => {
    test('the painted cells take the class and lose their blends and cliff; the ring loses its blends only', () => {
      const size = 5;
      const cells = {
        tiles: new Uint16Array(size * size).fill(3),
        blends: new Uint32Array(size * size).fill(1),
        extraBlends: new Uint32Array(size * size).fill(2),
        cliffs: new Uint32Array(size * size).fill(1),
      };
      const rect = paintTextureCells(cells, size, size, block(2, 2, 1, 1), ROCK);
      const at = (x: number, y: number) => y * size + x;

      assert.deepStrictEqual(rect, { x: 1, y: 1, width: 3, height: 3 });
      assert.strictEqual(cells.tiles[at(2, 2)], getStampedTile(ROCK, 2, 2));
      assert.deepStrictEqual([cells.blends[at(2, 2)], cells.extraBlends[at(2, 2)], cells.cliffs[at(2, 2)]], [0, 0, 0]);
      for (const [x, y] of [[1, 1], [2, 1], [3, 1], [1, 2], [3, 2], [1, 3], [2, 3], [3, 3]]) {
        assert.deepStrictEqual([cells.tiles[at(x, y)], cells.blends[at(x, y)], cells.extraBlends[at(x, y)], cells.cliffs[at(x, y)]], [3, 0, 0, 1], `ring cell ${x},${y}`);
      }
      for (const [x, y] of [[0, 0], [4, 4], [0, 2], [4, 1]]) {
        assert.deepStrictEqual([cells.tiles[at(x, y)], cells.blends[at(x, y)], cells.extraBlends[at(x, y)]], [3, 1, 2], `outside cell ${x},${y}`);
      }
    });

    test('a cell the brush weighs nothing is not painted, and the ring is cut to the map', () => {
      const cells = { tiles: new Uint16Array(9), blends: new Uint32Array(9).fill(1), extraBlends: new Uint32Array(9), cliffs: new Uint32Array(9) };
      const footprint = block(0, 0, 2, 1);

      footprint.weights[1] = 0;

      const rect = paintTextureCells(cells, 3, 3, footprint, ROCK);

      assert.deepStrictEqual(rect, { x: 0, y: 0, width: 3, height: 2 });
      assert.strictEqual(cells.tiles[0], getStampedTile(ROCK, 0, 0));
      assert.strictEqual(cells.tiles[1], 0);
      assert.deepStrictEqual([...cells.blends], [0, 0, 1, 0, 0, 1, 1, 1, 1]);
    });

    test('a stroke sends one patch named for the class, I picks the class under the pointer, Escape puts the cells back', () => {
      const size = 8;
      const heights = { width: size, height: size, border: 0, boundaries: [], samples: new Uint16Array(size * size) } as unknown as HeightsView;
      const textures = {
        tiles: new Uint16Array(size * size),
        blends: new Uint32Array(size * size).fill(1),
        extraBlends: new Uint32Array(size * size),
        cliffs: new Uint32Array(size * size),
        textureClasses: [GRASS, ROCK],
        blendRecords: [],
        cliffRecords: [],
      };
      const terrain = { textures, passability: { version: 18, planes: 6, flags: new Uint8Array(size * size) } } as unknown as TerrainView;
      const sent: [TerrainPatch, string][] = [];
      let picked: number | undefined;
      let textureClass: number | undefined;
      let refusal: string | undefined;
      const paint = createTexturePaint({
        brush: { size: 1, strength: 0.3, softEdge: 0.5, shape: 'square', falloff: 'smooth' },
        getHeights: () => heights,
        getTerrain: () => terrain,
        getEditRefusal: () => refusal,
        getTextureClass: () => textureClass,
        onPicked: (index) => (picked = index),
        send: (patch, label) => sent.push([patch, label]),
        onChange: () => {},
      });

      assert.match(paint.refuse()!, /Pick a texture/);
      refusal = 'read-only';
      textureClass = 1;
      assert.strictEqual(paint.refuse(), 'read-only');
      refusal = undefined;
      assert.strictEqual(paint.refuse(), undefined);

      paint.begin([4, 4], false);
      paint.dab([4, 4], false);
      paint.end([4, 4]);
      assert.strictEqual(sent.length, 1);

      const [patch, label] = sent[0];

      assert.strictEqual(label, 'Paint RockB');
      assert.deepStrictEqual(patch.rect, { x: 2, y: 2, width: 5, height: 5 });
      assert.strictEqual(textures.tiles[4 * size + 4], getStampedTile(ROCK, 4, 4));
      assert.strictEqual(patch.tiles![2 * 5 + 2], getStampedTile(ROCK, 4, 4));
      assert.ok(Array.from(patch.blends!).every((value) => value === 0));

      assert.strictEqual(paint.pick!([4.5, 4.5]), 'Texture picked: RockB');
      assert.strictEqual(picked, 1);
      assert.strictEqual(paint.pick!([0, 0]), 'Texture picked: GrassA');

      textureClass = 0;
      paint.begin([1, 1], false);
      paint.dab([1, 1], false);
      paint.cancel();
      assert.strictEqual(textures.tiles[size + 1], 0);
      assert.strictEqual(textures.blends[0], 1);
      assert.strictEqual(sent.length, 1);
    });

    test('a painted patch saves through the terrain store and reads back with the new tiles and cleared blends', () => {
      const map = buildMap();
      const tiles = [getStampedTile(ROCK, 0, 0), getStampedTile(ROCK, 1, 0)];
      const edited = applyMapEdit(map, { kind: 'terrainPatch', rect: { x: 0, y: 0, width: 2, height: 1 }, tiles, blends: [0, 0], extraBlends: [0, 0], cliffs: [0, 0] });
      const read = parseMap(writeMap(edited));

      assert.deepStrictEqual([...read.blendTiles!.tiles.slice(0, 4)], [16, 17, 4, 5]);
      assert.deepStrictEqual([...read.blendTiles!.blends.slice(0, 4)], [0, 0, 0, 0]);
      assert.deepStrictEqual(read.blendTiles!.blendRecords.length, 2);
    });
  });

  suite('adding a class', () => {
    test('the class goes after the last, its tiles after theirs, and the rest of the chunk is kept as read', () => {
      const map = buildMap();
      const before = getMapTerrain(map);
      const after = addTextureClass(before, 'SandC', 4);
      const list = readTextureClassList(after.blend!.tail);

      assert.strictEqual(list.bitmapTileCount, 24);
      assert.deepStrictEqual(list.classes[2], { firstTile: 8, tileCount: 16, width: 4, name: 'SandC' });
      assert.strictEqual(after.blocks, before.blocks);

      const oldTail = before.blend!.tail;
      const insertAt = readTextureClassList(oldTail).end;

      assert.deepStrictEqual(after.blend!.tail.subarray(insertAt + 18 + 5), oldTail.subarray(insertAt));
      assert.deepStrictEqual(after.blend!.tail.subarray(4, 12), oldTail.subarray(4, 12));
      assert.strictEqual(new DataView(after.blend!.tail.buffer).getInt32(insertAt + 12, true), 0);
    });

    test('an added class saves, reads back with its records intact, and saves again byte for byte', () => {
      const map = buildMap();
      const added = applyMapEdit(map, { kind: 'textureClassAdd', name: 'SandC', width: 4 });

      assert.deepStrictEqual(added.blendTiles!.textureClasses.map((entry) => entry.name), ['GrassA', 'RockB', 'SandC']);
      assert.strictEqual(added.blendTiles!.bitmapTileCount, 24);

      const bytes = writeMap(added);
      const read = parseMap(bytes);

      assert.deepStrictEqual(read.problems, []);
      assert.deepStrictEqual(read.blendTiles!.textureClasses[2], { firstTile: 8, tileCount: 16, width: 4, name: 'SandC' });
      assert.deepStrictEqual(read.blendTiles!.blendRecords.map((record) => record.tile), [16, 20]);
      assert.deepStrictEqual(read.blendTiles!.cliffRecords[0].uvs, [0, 1, 0.5, 1, 0.5, 0.5, 0, 0.5]);
      assert.deepStrictEqual([...read.blendTiles!.tiles], BLEND_TILES.tiles);
      assert.deepStrictEqual(writeMap(read), bytes);

      const chunk = findChunk(read.chunks, 'BlendTileData')!;

      assert.deepStrictEqual(writeBlendTileData(getMapTerrain(read)), read.body.subarray(chunk.start, chunk.end));
    });

    test('the class added, a stroke of it reads back as the new class', () => {
      const added = applyMapEdit(buildMap(), { kind: 'textureClassAdd', name: 'SandC', width: 4 });
      const sand = added.blendTiles!.textureClasses[2];
      const painted = applyMapEdit(added, { kind: 'terrainPatch', rect: { x: 3, y: 2, width: 1, height: 1 }, tiles: [getStampedTile(sand, 3, 2)] });
      const read = parseMap(writeMap(painted));
      const layout = createTileLayout(read.blendTiles!.textureClasses);

      assert.strictEqual(layout.getCell(read.blendTiles!.tiles[11])?.textureClass, 2);
    });

    test('a class already present, a name that is not one word or a width past 16 tiles is refused', () => {
      const terrain = getMapTerrain(buildMap());

      assert.throws(() => addTextureClass(terrain, 'grassa', 2), /already has the texture grassa/);
      assert.throws(() => addTextureClass(terrain, 'Two words', 2), /one word/);
      assert.throws(() => addTextureClass(terrain, 'Wide', 17), /1 to 16 tiles across/);
    });

    test('a class a stroke painted from another tile than the map adds it at is refused, so its cells never name tiles of nothing', () => {
      const terrain = getMapTerrain(buildMap());
      const end = readTextureClassList(terrain.blend!.tail).bitmapTileCount;

      assert.throws(() => addTextureClass(terrain, 'SandC', 2, end + 4), new RegExp(`painted from tile ${end + 4}, but the map adds it at tile ${end}`));
      assert.strictEqual(readTextureClassList(addTextureClass(terrain, 'SandC', 2, end).blend!.tail).classes.at(-1)?.firstTile, end);
    });

    test('a map whose BlendTileData is too old to paint takes no texture class either', () => {
      assert.throws(() => addTextureClass(getMapTerrain(buildMap(BLEND_TILES, 8)), 'SandC', 2), /too old to edit terrain/);
    });

    test('the tile budget takes a class up to 3,095 tiles and refuses one past it, with the reason', () => {
      assert.strictEqual(describeTextureBudgetRefusal(10, 3095 - 16, 4), undefined);
      assert.match(describeTextureBudgetRefusal(10, 3095 - 15, 4)!, /needs 16 tiles: 3,080 of 3,095 are used/);

      const terrain = getMapTerrain(buildMap({ width: 2, height: 2, classes: [{ firstTile: 0, tileCount: 3094, width: 1, name: 'Big' }] }));
      const full = addTextureClass(terrain, 'Last', 1);

      assert.strictEqual(readTextureClassList(full.blend!.tail).bitmapTileCount, 3095);
      assert.throws(() => addTextureClass(full, 'OneMore', 1), /needs 1 tiles: 3,095 of 3,095 are used/);
    });

    test('the class budget takes the 199th class and refuses the 200th, with the reason', () => {
      assert.strictEqual(describeTextureBudgetRefusal(MAX_TEXTURE_CLASSES - 1, 0, 1), undefined);

      const terrain = getMapTerrain(buildMap({ width: 2, height: 2, classes: oneTileClasses(198) }));
      const full = addTextureClass(terrain, 'Last', 1);

      assert.strictEqual(readTextureClassList(full.blend!.tail).classes.length, 199);
      assert.throws(() => addTextureClass(full, 'OneMore', 1), /holds 199 texture classes, the most the game takes is 199/);
      assert.match(describeAddRefusal(readTextureClassList(full.blend!.tail).classes)!, /199 texture classes/);
    });

    test('a class list whose count passes the bytes is refused before anything is built', () => {
      const tail = new Uint8Array(20);

      new DataView(tail.buffer).setInt32(12, 1_000_000, true);
      assert.throws(() => readTextureClassList(tail), /do not fit/);
    });

    test('the page learns of a class added, or taken away by an undo', () => {
      const map = buildMap();
      const added = applyMapEdit(map, { kind: 'textureClassAdd', name: 'SandC', width: 4 });

      assert.strictEqual(diffTextureClasses(map, map), undefined);
      assert.deepStrictEqual(diffTextureClasses(map, added)?.textureClasses.map((entry) => entry.name), ['GrassA', 'RockB', 'SandC']);
      assert.deepStrictEqual(diffTextureClasses(added, map)?.textureClasses.length, 2);
    });
  });

  suite('texture width', () => {
    const tga = (width: number) => {
      const bytes = new Uint8Array(18);

      new DataView(bytes.buffer).setUint16(12, width, true);
      return bytes;
    };

    test('reads a TGA or DDS width and gives 64 pixels a tile, refusing past 1024', () => {
      const dds = new Uint8Array(128);

      dds.set([0x44, 0x44, 0x53, 0x20]);
      new DataView(dds.buffer).setUint32(16, 512, true);
      assert.strictEqual(readTextureWidth(tga(256)), 256);
      assert.strictEqual(readTextureWidth(dds), 512);
      assert.strictEqual(readTextureWidth(new Uint8Array(4)), undefined);
      assert.strictEqual(getClassWidth(254), 3);
      assert.strictEqual(getClassWidth(1024), 16);
      assert.strictEqual(getClassWidth(2048), undefined);
      assert.strictEqual(getClassWidth(32), undefined);
    });

    test('a terrain type resolves through terrain.ini to its texture, or says what is missing', async () => {
      const sources = (files: Record<string, Uint8Array>) => ({
        readTerrainBlock: async (name: string) => (name === 'GrassC' ? ['  Texture = TGrass_C.tga'] : name === 'Bare' ? ['  Class = GRASS'] : undefined),
        readFile: async (path: string) => files[path],
      });

      assert.strictEqual(await resolveClassWidth('GrassC', sources({ 'art/terrain/TGrass_C.tga': tga(512) })), 8);
      await assert.rejects(resolveClassWidth('Nope', sources({})), /Nope is not in terrain.ini/);
      await assert.rejects(resolveClassWidth('Bare', sources({})), /names no Texture/);
      await assert.rejects(resolveClassWidth('GrassC', sources({})), /not in the load order/);
      await assert.rejects(resolveClassWidth('GrassC', sources({ 'art/terrain/TGrass_C.tga': tga(2048) })), /2048 pixels wide/);
    });
  });

  test('the counter says the tiles the classes cut against the budget', () => {
    assert.strictEqual(countTextureTiles([GRASS, ROCK]), 8);
    assert.strictEqual(formatTileBudget(1216), 'Texture tiles 1,216 / 3,095');
    assert.strictEqual(describeAddRefusal([GRASS, ROCK]), undefined);
  });
});
