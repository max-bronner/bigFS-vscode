import * as assert from 'assert';
import type { MapBlendRecord, MapTextureClass } from '../../formats/map/mapBlendTiles';
import type { TerrainPatch } from '../../formats/map/mapTerrain';
import { findHardSeams } from '../../game/mapdebug/findHardSeams';
import type { BrushMerge } from '../../game/mapbrush/mapBrush';
import { createBlendRecordIndex, regenerateBlends } from '../../game/terrain/blendGenerate';
import { createHardEdgeReader } from '../../game/terrain/hardEdges';
import { createLayerOrder, softenEdges } from '../../game/terrain/softenEdges';
import type { SoftenOptions, SoftenSurface } from '../../game/terrain/softenEdges';
import { createTileLayout, getStampedTile } from '../../game/terrain/tileLayout';
import { createEdgeSoftenPaint } from '../../webview/map/brush/edgeSoftenPaint';
import { createTexturePaint } from '../../webview/map/brush/texturePaint';
import type { HeightsView, TerrainView } from '../../webview/map/protocol';

const GRASS: MapTextureClass = { firstTile: 0, tileCount: 16, width: 4, name: 'Grass' };
const ROCK: MapTextureClass = { firstTile: 16, tileCount: 16, width: 4, name: 'Rock' };
const SAND: MapTextureClass = { firstTile: 32, tileCount: 16, width: 4, name: 'Sand' };
const MUD: MapTextureClass = { firstTile: 48, tileCount: 16, width: 4, name: 'Mud' };
const CLASSES = [GRASS, ROCK, SAND, MUD];
const layout = createTileLayout(CLASSES);

const record = (tile: number, flags: Partial<MapBlendRecord>): MapBlendRecord => ({
  tile,
  horizontal: false,
  vertical: false,
  rightDiagonal: false,
  leftDiagonal: false,
  inverted: false,
  longDiagonal: 0,
  customEdgeClass: -1,
  ...flags,
});

const halves = (size: number, split: number) => ({
  tiles: Uint16Array.from({ length: size * size }, (_, at) => getStampedTile(at % size < split ? GRASS : ROCK, at % size, Math.floor(at / size))),
  blends: new Uint32Array(size * size),
  extraBlends: new Uint32Array(size * size),
  cliffs: new Uint32Array(size * size),
  textureClasses: CLASSES,
  blendRecords: [] as MapBlendRecord[],
  cliffRecords: [],
});

type Textures = ReturnType<typeof halves>;

const grid = (size: number) => ({ width: size, height: size, border: 0, boundaries: [[size - 1, size - 1]] as [number, number][] });

const surfaceOf = (textures: Textures, size: number): SoftenSurface => ({
  width: size,
  height: size,
  tiles: textures.tiles,
  blends: textures.blends,
  extraBlends: textures.extraBlends,
  classes: CLASSES,
  records: textures.blendRecords,
});

const soften = (textures: Textures, size: number, rect = { x: 0, y: 0, width: size, height: size }, options: SoftenOptions = {}) => {
  const reader = createHardEdgeReader(textures, size);
  const surface = surfaceOf(textures, size);

  return softenEdges(surface, reader, rect, createBlendRecordIndex(textures.blendRecords), { order: () => createLayerOrder(reader, surface), ...options });
};

const classAt = (textures: Textures, at: number) => layout.getCell(textures.tiles[at])?.textureClass;
const isHard = (textures: Textures, size: number, x: number, y: number) => createHardEdgeReader(textures, size).isHardEdge(y * size + x, 'east');

suite('Map soften edges', () => {
  test('a hard edge under the brush turns soft, every cell keeping its class and its cliff record', () => {
    const size = 10;
    const textures = halves(size, 5);

    textures.cliffs[8 * size + 8] = 1;
    const classes = Array.from(textures.tiles, (_, at) => classAt(textures, at));
    const result = soften(textures, size, { x: 3, y: 2, width: 4, height: 3 });

    assert.strictEqual(result.softened, 3, 'the east edges of column 4 in rows 2 to 4');
    assert.strictEqual(result.left, 0);
    for (const row of [2, 3, 4]) {
      assert.ok(!isHard(textures, size, 4, row), `row ${row} is soft`);
    }
    assert.ok(isHard(textures, size, 4, 7), 'an edge the brush missed stays hard');
    assert.deepStrictEqual(Array.from(textures.tiles, (_, at) => classAt(textures, at)), classes);
    assert.strictEqual(textures.cliffs[8 * size + 8], 1);
    assert.ok(textures.cliffs.every((value, at) => value === (at === 8 * size + 8 ? 1 : 0)));
  });

  test('the type with fewer cells lies over where the map blends the pair nowhere, so the other side fades it in', () => {
    const size = 10;
    const textures = halves(size, 7);

    soften(textures, size);
    for (let row = 0; row < size - 1; row++) {
      assert.ok(textures.blends[row * size + 6] > 0, `grass cell in row ${row} fades rock in`);
      assert.strictEqual(textures.blends[row * size + 7], 0);
    }

    const faded = textures.blendRecords[textures.blends[3 * size + 6] - 1];

    assert.strictEqual(layout.getCell(faded.tile)?.textureClass, 1, 'the record names rock');
    assert.ok(faded.horizontal && !faded.inverted, 'and fades toward +x');
  });

  test('the way the map already blends a pair wins over the cell count', () => {
    const size = 10;
    const textures = halves(size, 7);

    textures.blendRecords.push(record(getStampedTile(GRASS, 9, 9), { horizontal: true, inverted: true }));
    textures.tiles[9 * size + 9] = getStampedTile(ROCK, 9, 9);
    textures.blends[9 * size + 9] = 1;
    soften(textures, size, { x: 0, y: 0, width: size, height: 5 });
    for (let row = 0; row < 5; row++) {
      assert.ok(textures.blends[row * size + 7] > 0, `rock cell in row ${row} fades grass in`);
      assert.strictEqual(textures.blends[row * size + 6], 0);
    }
  });

  test('soft blends inside and outside the brush stay as they were', () => {
    const size = 10;
    const textures = halves(size, 5);

    textures.blendRecords.push(record(getStampedTile(ROCK, 4, 0), { horizontal: true }));
    for (let row = 0; row < 5; row++) {
      textures.blends[row * size + 4] = 1;
    }
    const before = Array.from(textures.blends);
    const result = soften(textures, size);

    assert.strictEqual(result.softened, 5);
    before.forEach((value, at) => {
      if (value) {
        assert.strictEqual(textures.blends[at], value, `cell ${at} keeps its blend`);
      }
    });
    assert.strictEqual(findHardSeams(grid(size), textures).edgeCount, 0);
  });

  test('a point no choice of types fits, as a cell would need a third layer, stays hard and is counted', () => {
    const size = 10;
    const textures = halves(size, size);
    const [grassCell, mudCell] = [4 * size + 4, 4 * size + 5];

    textures.cliffs.fill(1);
    textures.cliffs[grassCell] = textures.cliffs[mudCell] = 0;
    textures.tiles[mudCell] = getStampedTile(SAND, 5, 4);
    textures.blendRecords.push(
      record(getStampedTile(ROCK, 4, 4), { leftDiagonal: true, inverted: true }),
      record(getStampedTile(MUD, 4, 4), { leftDiagonal: true }),
      record(getStampedTile(ROCK, 5, 4), { rightDiagonal: true, inverted: true }),
      record(getStampedTile(MUD, 5, 4), { rightDiagonal: true }),
    );
    [textures.blends[grassCell], textures.extraBlends[grassCell], textures.blends[mudCell], textures.extraBlends[mudCell]] = [1, 2, 3, 4];

    const result = soften(textures, size);

    assert.strictEqual(result.left, 1);
    assert.strictEqual(result.softened, 0);
    assert.deepStrictEqual([textures.blends[grassCell], textures.extraBlends[grassCell], textures.blends[mudCell], textures.extraBlends[mudCell]], [1, 2, 3, 4]);
  });

  test('a cell meeting the type only at a corner the new records fade to takes a corner record, so the fade ends in no cut', () => {
    const size = 10;
    const textures = halves(size, size);

    for (let y = 4; y < 7; y++) {
      for (let x = 4; x < 7; x++) {
        textures.tiles[y * size + x] = getStampedTile(ROCK, x, y);
      }
    }
    soften(textures, size);

    const west = textures.blendRecords[textures.blends[4 * size + 3] - 1];
    const corner = textures.blendRecords[textures.blends[3 * size + 3] - 1];

    assert.ok(west.horizontal && !west.inverted, 'the cell west of the square fades it in toward +x, up to its south-east corner');
    assert.ok(corner, 'the cell diagonal to the square\'s south-west corner fades it in too');
    assert.ok(corner.rightDiagonal && !corner.inverted && !corner.longDiagonal, 'at its north-east corner only');
    assert.strictEqual(textures.blends[1 * size + 1], 0, 'a cell farther off takes nothing');
  });

  test('Auto keeps the side that fades along a border as the settled point next along it has it, over the map\'s order', () => {
    const size = 6;
    const textures = halves(size, 3);

    textures.tiles[3 * size + 2] = getStampedTile(ROCK, 2, 3);
    textures.blendRecords.push(record(getStampedTile(GRASS, 2, 3), { vertical: true, inverted: true }), record(getStampedTile(ROCK, 0, 0), { horizontal: true }));
    textures.blends[3 * size + 2] = 1;
    textures.blends[0] = textures.blends[size] = 2;
    soften(textures, size, { x: 2, y: 2, width: 1, height: 1 });

    assert.ok(!isHard(textures, size, 2, 2));
    assert.strictEqual(textures.blends[2 * size + 2], 0, 'the grass cell stays flat');

    const north = textures.blendRecords[textures.blends[3 * size + 3] - 1];

    assert.strictEqual(layout.getCell(north.tile)?.textureClass, 0, 'the rock cell east of the fading one fades grass in too');
    assert.ok(north.leftDiagonal && north.inverted && !north.longDiagonal, 'at its south-west corner, where the border goes on');
  });
});

suite('Map soften edges: the stroke and Soften all hard edges', () => {
  const setUp = (version = 18, size = 10) => {
    const heights = { width: size, height: size, border: 0, boundaries: [[size - 1, size - 1]], samples: new Uint16Array(size * size) } as unknown as HeightsView;
    const textures = halves(size, 5);
    const terrain = { textures, passability: { version, planes: 6, flags: new Uint8Array(size * size) } } as unknown as TerrainView;
    const sent: [TerrainPatch, string][] = [];
    const notes: string[] = [];
    const drawn: unknown[] = [];
    const paint = createEdgeSoftenPaint({
      brush: { size: 2, strength: 0.3, softEdge: 0.5, shape: 'square', falloff: 'smooth' },
      getHeights: () => heights,
      getTerrain: () => terrain,
      getEditRefusal: () => undefined,
      send: (patch, label) => sent.push([patch, label]),
      onChange: (rect) => drawn.push(rect),
      notify: (message) => notes.push(message),
    });

    return { textures, terrain, sent, notes, drawn, paint, size };
  };

  test('a stroke draws each dab at once and sends one patch of blends only, labelled Soften texture edges; Escape puts them back', () => {
    const { textures, sent, drawn, paint, size } = setUp();

    assert.strictEqual(paint.refuse(), undefined);
    paint.begin([5, 4], false);
    paint.dab([5, 4], false);
    paint.flush();
    assert.strictEqual(drawn.length, 1, 'the first dab is drawn before the pointer moves');
    paint.dab([5, 6], false);
    paint.end([5, 6]);

    assert.strictEqual(sent.length, 1);
    const [patch, label] = sent[0];

    assert.strictEqual(label, 'Soften texture edges');
    assert.ok(patch.blends && patch.extraBlends && patch.blendRecords);
    assert.strictEqual(patch.tiles, undefined);
    assert.strictEqual(patch.cliffs, undefined);
    assert.strictEqual(patch.heights, undefined);
    assert.ok(!isHard(textures, size, 4, 4) && !isHard(textures, size, 4, 6));
    assert.ok(isHard(textures, size, 4, 0), 'beyond the brush the edge stays hard');

    const before = Array.from(textures.blends);

    paint.begin([5, 1], false);
    paint.dab([5, 1], false);
    paint.cancel();
    assert.deepStrictEqual(Array.from(textures.blends), before);
    assert.strictEqual(textures.blendRecords.length, patch.blendRecords!.from + patch.blendRecords!.records.length);
  });

  test('Soften all hard edges clears the debug check\'s findings as one undo step and says how many it softened', () => {
    const { textures, sent, paint, size } = setUp();

    assert.strictEqual(findHardSeams(grid(size), textures).findings.length, 1);
    assert.strictEqual(paint.softenMap(), 'Softened 9 hard texture edges');
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0][1], 'Soften all hard texture edges');
    assert.strictEqual(findHardSeams(grid(size), textures).findings.length, 0);
    assert.strictEqual(findHardSeams(grid(size), textures).edgeCount, 0);
    assert.strictEqual(paint.softenMap(), 'No hard texture edges to soften');
    assert.strictEqual(sent.length, 1);
  });

  test('Soften all hard edges is refused past the record limit of the map\'s version, changing nothing', () => {
    const { textures, sent, paint } = setUp(10);
    const filler = record(0, { vertical: true });

    textures.blendRecords.push(...new Array<MapBlendRecord>(0xfffe).fill(filler));
    const blends = Array.from(textures.blends);

    assert.match(paint.softenMap(), /holds 65,535 blend records, the most its version takes/);
    assert.strictEqual(sent.length, 0);
    assert.strictEqual(textures.blendRecords.length, 0xfffe);
    assert.deepStrictEqual(Array.from(textures.blends), blends);
  });
});

const countHard = (textures: Textures, size: number) => {
  const reader = createHardEdgeReader(textures, size);
  let edges = 0;
  let corners = 0;

  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      for (const side of ['east', 'north'] as const) {
        const ends = (side === 'east' ? x + 2 < size : y + 2 < size) ? reader.getHardEnds(y * size + x, side) : 0;

        edges += ends === 3 ? 1 : 0;
        corners += ends === 1 || ends === 2 ? 1 : 0;
      }
    }
  }
  return { edges, corners };
};

const square = (size: number, from: number, side: number) => {
  const textures = halves(size, size);

  for (let y = from; y < from + side; y++) {
    for (let x = from; x < from + side; x++) {
      textures.tiles[y * size + x] = getStampedTile(ROCK, x, y);
    }
  }
  return textures;
};

const isFlat = (textures: Textures, size: number, x0: number, y0: number, x1: number, y1: number) => {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (textures.blends[y * size + x] || textures.extraBlends[y * size + x]) {
        return false;
      }
    }
  }
  return true;
};

suite('Map soften edges: edges read by what is drawn', () => {
  test('a swapped edge, each cell fading the other\'s type in, is hard along its length, and Auto leaves one side fading', () => {
    const size = 10;
    const textures = halves(size, 5);

    textures.blendRecords.push(record(getStampedTile(ROCK, 4, 0), { horizontal: true }), record(getStampedTile(GRASS, 5, 0), { horizontal: true, inverted: true }));
    for (let row = 0; row < size; row++) {
      textures.blends[row * size + 4] = 1;
      textures.blends[row * size + 5] = 2;
    }
    assert.strictEqual(createHardEdgeReader(textures, size).getHardEnds(3 * size + 4, 'east'), 0b11);
    assert.strictEqual(findHardSeams(grid(size), textures).edgeCount, 9);

    const result = soften(textures, size);

    assert.strictEqual(result.softened, 9);
    assert.deepStrictEqual(countHard(textures, size), { edges: 0, corners: 0 });
    for (let row = 0; row < size - 1; row++) {
      assert.ok(!textures.blends[row * size + 4] !== !textures.blends[row * size + 5], `row ${row}: one of the pair fades`);
    }
  });

  test('where the side that fades switches along a border, the two cells of one type either side of the switch meet at a hard corner', () => {
    const size = 10;
    const textures = halves(size, size);

    for (let at = 5 * size; at < size * size; at++) {
      textures.tiles[at] = getStampedTile(ROCK, at % size, Math.floor(at / size));
    }
    textures.blendRecords.push(record(getStampedTile(ROCK, 0, 4), { vertical: true }), record(getStampedTile(GRASS, 0, 5), { vertical: true, inverted: true }));
    for (let x = 0; x < size; x++) {
      textures.blends[(x < 5 ? 4 : 5) * size + x] = x < 5 ? 1 : 2;
    }

    const seams = findHardSeams(grid(size), textures);

    assert.strictEqual(seams.edgeCount, 0);
    assert.strictEqual(seams.cornerCount, 2, 'grass (4, 4) against (5, 4), rock (4, 5) against (5, 5), at the point (5, 5)');
    assert.match(seams.findings[0].message, /Rock against Grass with no fade between|Grass against Rock with no fade between/);
    soften(textures, size);
    assert.deepStrictEqual(countHard(textures, size), { edges: 0, corners: 0 });
  });

  test('one-sided blends and a square blended as WorldBuilder blends it show no hard edge or corner', () => {
    const size = 12;
    const textures = square(size, 4, 3);

    const layout12 = createTileLayout(CLASSES);
    const ranks = Uint8Array.from(textures.tiles, (tile) => (layout12.getCell(tile)?.textureClass === 1 ? 1 : 0));

    regenerateBlends(
      {
        width: size,
        height: size,
        tiles: textures.tiles,
        blends: textures.blends,
        extraBlends: textures.extraBlends,
        records: textures.blendRecords,
        classes: CLASSES,
        getClass: (tile) => layout12.getCell(tile)?.textureClass,
        ranks,
        before: { tiles: textures.tiles.slice(), blends: textures.blends.slice(), extraBlends: textures.extraBlends.slice() },
      },
      { x: 0, y: 0, width: size, height: size },
      createBlendRecordIndex(textures.blendRecords),
    );
    assert.ok(textures.blends.some((value) => value > 0));
    assert.deepStrictEqual(countHard(textures, size), { edges: 0, corners: 0 });
    assert.strictEqual(findHardSeams(grid(size), textures).findings.length, 0);
  });
});

suite('Map soften edges: the merge', () => {
  const size = 10;
  const rockCells = () => [4, 5, 6].flatMap((y) => [4, 5, 6].map((x) => y * size + x));

  test('Auto and Outwards fade the smaller patch out over the ground: the grass around the square fades it in, the square stays flat', () => {
    for (const merge of ['auto', 'outwards'] as const) {
      const textures = square(size, 4, 3);

      soften(textures, size, undefined, { merge });
      assert.deepStrictEqual(countHard(textures, size), { edges: 0, corners: 0 }, merge);
      assert.ok(rockCells().every((cell) => !textures.blends[cell]), `${merge}: the rock stays flat`);
      assert.ok([3 * size + 5, 5 * size + 3, 7 * size + 5, 5 * size + 7, 3 * size + 3].every((cell) => textures.blends[cell] > 0), `${merge}: the grass beside and diagonal to it fades rock in`);
    }
  });

  test('Inwards fades the ground in over the smaller patch: the square\'s cells fade grass in, the grass stays flat', () => {
    const textures = square(size, 4, 3);

    soften(textures, size, undefined, { merge: 'inwards' });
    assert.deepStrictEqual(countHard(textures, size), { edges: 0, corners: 0 });
    assert.ok(isFlat(textures, size, 0, 0, size, 4) && isFlat(textures, size, 0, 7, size, size), 'the grass stays flat');
    assert.ok([4, 5, 6].every((x) => textures.blends[4 * size + x] > 0 && textures.blends[6 * size + x] > 0), 'the square\'s rim fades grass in');
    assert.strictEqual(textures.blends[5 * size + 5], 0, 'its middle meets no grass');
    assert.strictEqual(layout.getCell(textures.blendRecords[textures.blends[4 * size + 5] - 1].tile)?.textureClass, 0);
  });

  test('a stroke\'s inner type is the one it starts on: Outwards from the grass fades the grass in over the square', () => {
    const textures = square(size, 4, 3);
    const heights = { width: size, height: size, border: 0, boundaries: [[size - 1, size - 1]], samples: new Uint16Array(size * size) } as unknown as HeightsView;
    const terrain = { textures, passability: { version: 18, planes: 6, flags: new Uint8Array(size * size) } } as unknown as TerrainView;
    const paint = createEdgeSoftenPaint({
      brush: { size: 4, strength: 0.3, softEdge: 0.5, shape: 'square', falloff: 'smooth' },
      getHeights: () => heights,
      getTerrain: () => terrain,
      getEditRefusal: () => undefined,
      getMerge: () => 'outwards',
      send: () => {},
      onChange: () => {},
      notify: () => {},
    });

    paint.begin([2.5, 5.5], false);
    paint.dab([5.5, 5.5], false);
    paint.end([5.5, 5.5]);
    assert.deepStrictEqual(countHard(textures, size), { edges: 0, corners: 0 });
    assert.ok([4, 5, 6].every((x) => textures.blends[4 * size + x] > 0), 'the square\'s rim fades grass in');
    assert.ok(isFlat(textures, size, 0, 0, size, 4), 'the grass south of it stays flat');
  });

  test('Hard takes the fades under the brush away, every edge there hard again', () => {
    const textures = square(size, 4, 3);

    soften(textures, size, undefined, { merge: 'outwards' });
    assert.ok(textures.blends.some((value) => value > 0));

    const result = soften(textures, size, undefined, { merge: 'hard' });

    assert.ok(textures.blends.every((value) => value === 0) && textures.extraBlends.every((value) => value === 0));
    assert.strictEqual(result.hardened, 12, 'the square\'s twelve edges');
    assert.deepStrictEqual(countHard(textures, size), { edges: 12, corners: 0 });
  });
});

suite('Map soften edges: the soft brush', () => {
  const size = 48;
  const paintStroke = (merge: BrushMerge) => {
    const heights = { width: size, height: size, border: 0, boundaries: [[size - 1, size - 1]], samples: new Uint16Array(size * size) } as unknown as HeightsView;
    const textures = halves(size, size);
    const terrain = { textures, verticalScale: 1, passability: { version: 18, planes: 6, flags: new Uint8Array(size * size) } } as unknown as TerrainView;
    const paint = createTexturePaint({
      brush: { size: 5, strength: 1, softEdge: 0.5, shape: 'circle', falloff: 'smooth' },
      getHeights: () => heights,
      getTerrain: () => terrain,
      getEditRefusal: () => undefined,
      getTextureClass: () => 1,
      getEdge: () => 'soft',
      getEdgeRecess: () => ({ share: 0.45, scale: 3, seed: 7 }),
      getMerge: () => merge,
      onPicked: () => {},
      send: () => {},
      onChange: () => {},
    });

    paint.begin([8, 10], false);
    for (let step = 0; step <= 20; step++) {
      const at: [number, number] = [8 + step * 1.5, 10 + step];

      paint.dab(at, false);
      paint.dabAtPointer([at[0] + 0.7, at[1] + 0.4]);
    }
    paint.end([38, 30]);
    return textures;
  };
  const countRim = (textures: Textures) => {
    const reader = createHardEdgeReader(textures, size);
    const counts = [0, 0];

    for (let py = 1; py < size - 1; py++) {
      for (let px = 1; px < size - 1; px++) {
        const cells = [(py - 1) * size + px - 1, (py - 1) * size + px, py * size + px - 1, py * size + px];
        const types = new Set(cells.map((cell) => reader.getType(cell)));

        if (types.size === 2) {
          counts[reader.getShownType(cells[0], 3)]++;
        }
      }
    }
    return { rock: counts[1], grass: counts[0] };
  };

  test('a Mixed soft stroke leaves no hard edge or corner, its rim still broken: rock fades over the grass at some points, grass over the rock at others', () => {
    const textures = paintStroke('mixed');
    const rim = countRim(textures);

    assert.deepStrictEqual(countHard(textures, size), { edges: 0, corners: 0 });
    assert.ok(rim.rock > (rim.rock + rim.grass) * 0.15 && rim.grass > (rim.rock + rim.grass) * 0.15, `rock shows at ${rim.rock} rim points, grass at ${rim.grass}`);
  });

  test('Outwards lays the stroke over the ground and Inwards under it, at every rim point', () => {
    const outwards = countRim(paintStroke('outwards'));
    const inwards = countRim(paintStroke('inwards'));

    assert.ok(outwards.rock > 0 && outwards.grass === 0, JSON.stringify(outwards));
    assert.ok(inwards.grass > 0 && inwards.rock === 0, JSON.stringify(inwards));
  });
});
