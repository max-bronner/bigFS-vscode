import * as assert from 'assert';
import { diffTerrain } from '../../features/map/terrainSync';
import { appendBlendRecords, findBlendRecords, readBlendRecords } from '../../formats/map/mapBlendRecords';
import type { MapBlendRecord, MapTextureClass } from '../../formats/map/mapBlendTiles';
import { applyMapEdit } from '../../formats/map/mapEdit';
import { findChunk, parseMap, writeMap } from '../../formats/map/mapFile';
import { writeBlendTileData } from '../../formats/map/mapTerrain';
import type { TerrainPatch } from '../../formats/map/mapTerrain';
import { getMapTerrain } from '../../formats/map/mapTerrainEdit';
import { findAutoPaintRule, readCellGround } from '../../game/terrain/autoPaint';
import type { AutoPaintRule } from '../../game/terrain/autoPaint';
import { createBlendRecordIndex, createBlendRecordKeys, getBlendShape, getBlendShapes, getNeighbourMask, regenerateBlends } from '../../game/terrain/blendGenerate';
import type { BlendShape } from '../../game/terrain/blendGenerate';
import { createTileLayout, getStampedTile } from '../../game/terrain/tileLayout';
import { createTexturePaint, isNoisePainted } from '../../webview/map/brush/texturePaint';
import type { TextureEdge } from '../../webview/map/brush/texturePaint';
import type { HeightsView, TerrainView } from '../../webview/map/protocol';
import { buildBlendTilePayload, buildTerrainMap } from './mapSynth';

const GRASS: MapTextureClass = { firstTile: 0, tileCount: 4, width: 2, name: 'GrassA' };
const ROCK: MapTextureClass = { firstTile: 4, tileCount: 4, width: 2, name: 'RockB' };
const SAND: MapTextureClass = { firstTile: 8, tileCount: 4, width: 2, name: 'SandC' };
const CLASSES = [GRASS, ROCK, SAND];

const [E, N, W, S, NE, NW, SW, SE] = [1, 2, 4, 8, 16, 32, 64, 128];

const flags = (shape: BlendShape | undefined) =>
  shape &&
  [
    shape.horizontal && 'H',
    shape.vertical && 'V',
    shape.rightDiagonal && 'R',
    shape.leftDiagonal && 'L',
    shape.inverted && '-',
    shape.longDiagonal && 'long',
  ]
    .filter(Boolean)
    .join('');

const toTiles = (rows: string[]) => {
  const height = rows.length;
  const width = rows[0].length;
  const tiles = new Uint32Array(width * height);

  rows.forEach((row, line) => {
    [...row].forEach((letter, x) => {
      const y = height - 1 - line;

      tiles[y * width + x] = getStampedTile(CLASSES['GRS'.indexOf(letter)], x, y);
    });
  });
  return { width, height, tiles };
};

const regenerate = (rows: string[], painted: string[], records: MapBlendRecord[] = [], before?: { blends: number[]; extraBlends: number[] }) => {
  const { width, height, tiles } = toTiles(rows);
  const layout = createTileLayout(CLASSES);
  const ranks = new Uint8Array(width * height);

  painted.forEach((row, line) => [...row].forEach((mark, x) => (ranks[(height - 1 - line) * width + x] = mark === '*' ? 1 : 0)));

  const blends = Uint32Array.from(before?.blends ?? new Array(width * height).fill(0));
  const extraBlends = Uint32Array.from(before?.extraBlends ?? new Array(width * height).fill(0));
  const index = createBlendRecordIndex(records);

  regenerateBlends(
    {
      width,
      height,
      tiles,
      blends,
      extraBlends,
      records,
      classes: CLASSES,
      getClass: (tile) => layout.getCell(tile)?.textureClass,
      ranks,
      before: { tiles, blends: blends.slice(), extraBlends: extraBlends.slice() },
    },
    { x: 0, y: 0, width, height },
    index,
  );

  const describe = (value: number) => {
    const record = value > 0 ? records[value - 1] : undefined;

    return record ? `${'GRS'[layout.getCell(record.tile)!.textureClass]}${flags(record)}` : '.';
  };
  const cell = (x: number, y: number) => {
    const at = y * width + x;

    return extraBlends[at] ? `${describe(blends[at])}+${describe(extraBlends[at])}` : describe(blends[at]);
  };

  return { cell, records, index, blends, extraBlends, width };
};

suite('Map soft texture blends', () => {
  suite('the record a neighbourhood takes', () => {
    test('an edge neighbour gives a straight record, toward it; the corners on its side change nothing', () => {
      assert.strictEqual(flags(getBlendShape(E)), 'H');
      assert.strictEqual(flags(getBlendShape(E | NE | SE)), 'H');
      assert.strictEqual(flags(getBlendShape(W | NW)), 'H-');
      assert.strictEqual(flags(getBlendShape(N | NE | NW)), 'V');
      assert.strictEqual(flags(getBlendShape(S)), 'V-');
      assert.strictEqual(flags(getBlendShape(E | SW)), 'H');
    });

    test('a lone corner gives a diagonal record, south-west first, then north-west, south-east, north-east', () => {
      assert.strictEqual(flags(getBlendShape(NE)), 'R');
      assert.strictEqual(flags(getBlendShape(SE)), 'R-');
      assert.strictEqual(flags(getBlendShape(NW)), 'L');
      assert.strictEqual(flags(getBlendShape(SW)), 'L-');
      assert.strictEqual(flags(getBlendShape(NE | SW)), 'L-');
      assert.strictEqual(flags(getBlendShape(NE | NW)), 'L');
      assert.strictEqual(flags(getBlendShape(NE | SE)), 'R-');
    });

    test('two edges at a right angle give the long diagonal of their corner', () => {
      assert.strictEqual(flags(getBlendShape(E | N | NE)), 'Rlong');
      assert.strictEqual(flags(getBlendShape(E | S | SE | NW)), 'R-long');
      assert.strictEqual(flags(getBlendShape(W | N)), 'Llong');
      assert.strictEqual(flags(getBlendShape(W | S | SW)), 'L-long');
    });

    test('edges on opposite sides or no neighbour give no record', () => {
      assert.strictEqual(getBlendShape(E | W), undefined);
      assert.strictEqual(getBlendShape(N | S | NE), undefined);
      assert.strictEqual(getBlendShape(E | N | W), undefined);
      assert.strictEqual(getBlendShape(0), undefined);
    });

    test('a class on opposite sides takes one record per side, so a strip one cell wide still fades', () => {
      assert.deepStrictEqual(getBlendShapes(E | W).map(flags), ['H', 'H-']);
      assert.deepStrictEqual(getBlendShapes(N | S | NE).map(flags), ['V', 'V-']);
      assert.deepStrictEqual(getBlendShapes(E | N | W).map(flags), ['Rlong', 'Llong']);
      assert.deepStrictEqual(getBlendShapes(E | N | W | S).map(flags), ['Rlong', 'L-long']);
      assert.deepStrictEqual(getBlendShapes(E | NE).map(flags), ['H']);
      assert.deepStrictEqual(getBlendShapes(0), []);

      const { cell } = regenerate(['RRR', 'GGG', 'RRR'], ['***', '...', '***']);

      assert.strictEqual(cell(1, 1), 'RV+RV-');
    });

    test('the mask names the neighbours inside the map only', () => {
      assert.strictEqual(getNeighbourMask(3, 3, 0, 0, () => true), E | N | NE);
      assert.strictEqual(getNeighbourMask(3, 3, 1, 1, (at) => at === 5), E);
    });
  });

  suite('regenerated blends at synthetic boundaries', () => {
    test('a straight boundary: the cells beside the painted ones fade it in toward +x, the painted ones stay flat', () => {
      const { cell, records } = regenerate(['GGRR', 'GGRR', 'GGRR'], ['..**', '..**', '..**']);

      assert.deepStrictEqual([0, 1, 2].map((y) => cell(1, y)), ['RH', 'RH', 'RH']);
      assert.deepStrictEqual([0, 1, 2].map((y) => cell(0, y)), ['.', '.', '.']);
      assert.deepStrictEqual([0, 1, 2].map((y) => cell(2, y)), ['.', '.', '.']);
      assert.ok(records.some((record) => record.tile === getStampedTile(ROCK, 1, 0)));
      assert.ok(records.every((record) => record.customEdgeClass === -1));
    });

    test('an inverted boundary: painted on the west, the cells east of it fade toward -x', () => {
      const { cell } = regenerate(['RRGG', 'RRGG'], ['**..', '**..']);

      assert.deepStrictEqual([cell(2, 0), cell(2, 1), cell(3, 0)], ['RH-', 'RH-', '.']);
    });

    test('a diagonal boundary: a cell with the class north and east takes the long diagonal, one with it at a corner only the short one', () => {
      const { cell } = regenerate(['GRRR', 'GGRR', 'GGGR', 'GGGG'], ['.***', '..**', '...*', '....']);

      assert.deepStrictEqual([cell(2, 1), cell(1, 2)], ['RRlong', 'RRlong']);
      assert.deepStrictEqual([cell(1, 1), cell(0, 2)], ['RR', 'RR']);
      assert.strictEqual(cell(3, 0), 'RV');
      assert.strictEqual(cell(0, 1), '.');
    });

    test('a corner: one painted cell blends into all eight around it, each toward it', () => {
      const { cell } = regenerate(['GGG', 'GRG', 'GGG'], ['...', '.*.', '...']);

      assert.deepStrictEqual(
        [cell(0, 1), cell(2, 1), cell(1, 0), cell(1, 2), cell(0, 0), cell(2, 2), cell(2, 0), cell(0, 2), cell(1, 1)],
        ['RH', 'RH-', 'RV', 'RV-', 'RR', 'RL-', 'RL', 'RR-', '.'],
      );
    });

    test('a cell keeps a layer whose neighbours did not change and puts the newly painted class over it', () => {
      const records: MapBlendRecord[] = [
        { tile: getStampedTile(SAND, 1, 0), horizontal: false, vertical: false, rightDiagonal: false, leftDiagonal: true, inverted: true, longDiagonal: 0, customEdgeClass: -1 },
      ];
      const { cell, blends } = regenerate(['GGR', 'SGR'], ['..*', '...'], records, { blends: [0, 0, 0, 0, 0, 0].map((_, at) => (at === 1 ? 1 : 0)), extraBlends: [0, 0, 0, 0, 0, 0] });

      assert.strictEqual(blends[1], 1, 'the old record is kept as it was, not made again');
      assert.strictEqual(cell(1, 0), 'SL-+RH');
    });

    test('a layer whose class is gone from around the cell is dropped', () => {
      const records: MapBlendRecord[] = [
        { tile: getStampedTile(SAND, 0, 0), horizontal: true, vertical: false, rightDiagonal: false, leftDiagonal: false, inverted: false, longDiagonal: 0, customEdgeClass: -1 },
      ];
      const { width, height, tiles } = toTiles(['GR']);
      const layout = createTileLayout(CLASSES);
      const blends = Uint32Array.from([1, 0]);
      const extraBlends = new Uint32Array(2);
      const beforeTiles = Uint32Array.from([tiles[0], getStampedTile(SAND, 1, 0)]);

      regenerateBlends(
        {
          width,
          height,
          tiles,
          blends,
          extraBlends,
          records,
          classes: CLASSES,
          getClass: (tile) => layout.getCell(tile)?.textureClass,
          ranks: Uint8Array.from([0, 1]),
          before: { tiles: beforeTiles, blends: blends.slice(), extraBlends },
        },
        { x: 0, y: 0, width, height },
        createBlendRecordIndex(records),
      );
      assert.strictEqual(layout.getCell(records[blends[0] - 1].tile)!.textureClass, 1);
      assert.strictEqual(extraBlends[0], 0);
    });

    test('between two painted classes the higher class lies over the lower, unless ranked otherwise', () => {
      const { cell } = regenerate(['GR'], ['**']);

      assert.deepStrictEqual([cell(0, 0), cell(1, 0)], ['RH', '.']);
    });
  });

  suite('record dedupe', () => {
    test('equal records are added once and a record the map holds already is reused', () => {
      const existing: MapBlendRecord = { tile: getStampedTile(ROCK, 0, 0), horizontal: true, vertical: false, rightDiagonal: false, leftDiagonal: false, inverted: false, longDiagonal: 0, customEdgeClass: -1 };
      const { records, index, blends, width } = regenerate(['GR', 'GR', 'GR', 'GR', 'GR'], ['.*', '.*', '.*', '.*', '.*'], [existing]);

      assert.strictEqual(blends[0], 1, 'row 0 reuses the record the map held');
      assert.strictEqual(blends[4 * width], 1, 'row 4 too');
      assert.strictEqual(index.added.length, 3, 'rows 1 to 3 each add one');
      assert.strictEqual(records.length, 4);
    });

    test('the index refuses past the limit a map version indexes', () => {
      const records: MapBlendRecord[] = [];
      const index = createBlendRecordIndex(records, 1);
      const record = (tile: number): MapBlendRecord => ({ tile, horizontal: true, vertical: false, rightDiagonal: false, leftDiagonal: false, inverted: false, longDiagonal: 0, customEdgeClass: -1 });

      assert.strictEqual(index.find(record(16)), 1);
      assert.strictEqual(index.find(record(16)), 1);
      assert.throws(() => index.find(record(17)), /most its version takes/);
    });

    test('kept keys carry over to the next index, and a record replaced in place is read again', () => {
      const record = (tile: number): MapBlendRecord => ({ tile, horizontal: true, vertical: false, rightDiagonal: false, leftDiagonal: false, inverted: false, longDiagonal: 0, customEdgeClass: -1 });
      const records = [record(16), record(16)];
      const keys = createBlendRecordKeys();

      assert.strictEqual(createBlendRecordIndex(records, undefined, keys).find(record(20)), 3);
      assert.strictEqual(createBlendRecordIndex(records, undefined, keys).find(record(20)), 3);
      assert.strictEqual(createBlendRecordIndex(records, undefined, keys).find(record(16)), 1);

      records.splice(0, records.length, record(24), record(16));
      assert.strictEqual(createBlendRecordIndex(records, undefined, keys).find(record(20)), 3);
      assert.strictEqual(createBlendRecordIndex(records, undefined, keys).find(record(16)), 2);
      assert.strictEqual(records.length, 3);
    });
  });

  suite('auto-paint rules', () => {
    test('the first rule a cell passes wins, the list order being the priority', () => {
      const rules: AutoPaintRule[] = [
        { condition: 'slopeAbove', value: 30, textureClass: 1 },
        { condition: 'heightBelow', value: 50, textureClass: 2 },
        { condition: 'heightAbove', value: 100, textureClass: 0 },
      ];

      assert.strictEqual(findAutoPaintRule(rules, { slope: 40, height: 10 }), 0);
      assert.strictEqual(findAutoPaintRule(rules, { slope: 10, height: 10 }), 1);
      assert.strictEqual(findAutoPaintRule(rules, { slope: 10, height: 200 }), 2);
      assert.strictEqual(findAutoPaintRule(rules, { slope: 10, height: 70 }), -1);
      assert.strictEqual(findAutoPaintRule([rules[2], rules[0]], { slope: 40, height: 200 }), 0, 'reordered, the height rule wins');
    });

    test('a cell\'s slope and height come from its four corners', () => {
      const samples = [0, 10, 20, 0, 10, 20, 0, 10, 20];
      const ground = readCellGround(samples, 3, 3, 1, 0, 0);

      assert.ok(Math.abs(ground.slope - 45) < 1e-9);
      assert.strictEqual(ground.height, 5);
      assert.strictEqual(readCellGround([4, 4, 4, 4], 2, 2, 0.5, 0, 0).slope, 0);
    });
  });

  suite('noise edge', () => {
    test('the same seed dithers the same cells, another seed others, and a covered cell is always painted', () => {
      const pick = (seed: number) => Array.from({ length: 400 }, (_, at) => isNoisePainted(0.5, at % 20, Math.floor(at / 20), 4, seed));

      assert.deepStrictEqual(pick(7), pick(7));
      assert.notDeepStrictEqual(pick(7), pick(8));
      assert.ok(pick(7).some(Boolean) && !pick(7).every(Boolean), 'the rim is dithered, not all or nothing');
      assert.ok(Array.from({ length: 50 }, (_, at) => isNoisePainted(1, at, 3, 4, 9)).every(Boolean));
      assert.ok(!isNoisePainted(0, 1, 1, 4, 9));
    });
  });

  suite('soft paint, end to end', () => {
    const size = 8;
    const setup = (edge: TextureEdge, samples = new Uint16Array(size * size)) => {
      const heights = { width: size, height: size, border: 0, boundaries: [], samples } as unknown as HeightsView;
      const textures = {
        tiles: Uint16Array.from({ length: size * size }, (_, at) => getStampedTile(GRASS, at % size, Math.floor(at / size))),
        blends: new Uint32Array(size * size),
        extraBlends: new Uint32Array(size * size),
        cliffs: new Uint32Array(size * size),
        textureClasses: CLASSES,
        blendRecords: [] as MapBlendRecord[],
        cliffRecords: [],
      };
      const terrain = { textures, verticalScale: 1, passability: { version: 18, planes: 6, flags: new Uint8Array(size * size) } } as unknown as TerrainView;
      const sent: [TerrainPatch, string][] = [];
      const paint = createTexturePaint({
        brush: { size: 1, strength: 0.3, softEdge: 0.5, shape: 'square', falloff: 'smooth' },
        getHeights: () => heights,
        getTerrain: () => terrain,
        getEditRefusal: () => undefined,
        getTextureClass: () => 1,
        getEdge: () => edge,
        onPicked: () => {},
        send: (patch, label) => sent.push([patch, label]),
        onChange: () => {},
      });

      return { paint, textures, sent };
    };

    test('a soft stroke sends its new records with the cells, which blend the ring around it', () => {
      const { paint, textures, sent } = setup('soft');

      paint.begin([4, 4], false);
      paint.dab([4, 4], false);
      paint.end([4, 4]);

      const [patch, label] = sent[0];

      assert.strictEqual(label, 'Paint RockB');
      assert.deepStrictEqual(patch.rect, { x: 2, y: 2, width: 5, height: 5 });
      assert.strictEqual(patch.blendRecords!.from, 0);
      assert.ok(patch.blendRecords!.records.length >= 8, 'four edges and four corners at least');
      assert.strictEqual(textures.blendRecords.length, patch.blendRecords!.records.length);
      const west = textures.blendRecords[textures.blends[4 * size + 2] - 1];

      assert.ok(west.horizontal && !west.inverted);
      assert.strictEqual(textures.blends[4 * size + 4], 0, 'the painted cells stay flat');
    });

    test('a hard stroke adds no record; Escape on a soft one takes its records back', () => {
      const hard = setup('hard');

      hard.paint.begin([4, 4], false);
      hard.paint.dab([4, 4], false);
      hard.paint.end([4, 4]);
      assert.strictEqual(hard.sent[0][0].blendRecords, undefined);

      const soft = setup('soft');

      soft.paint.begin([4, 4], false);
      soft.paint.dab([4, 4], false);
      soft.paint.cancel();
      assert.strictEqual(soft.textures.blendRecords.length, 0);
      assert.ok(Array.from(soft.textures.blends).every((value) => value === 0));
      assert.strictEqual(soft.sent.length, 0);
    });

    test('Escape on a stroke across the blocks the paint copies puts every cell back, blends the map held included', () => {
      const wide = 40;
      const heights = { width: wide, height: wide, border: 0, boundaries: [], samples: new Uint16Array(wide * wide) } as unknown as HeightsView;
      const held = { tile: getStampedTile(GRASS, 0, 0), horizontal: true, vertical: false, rightDiagonal: false, leftDiagonal: false, inverted: false, longDiagonal: 0, customEdgeClass: -1 };
      const textures = {
        tiles: Uint16Array.from({ length: wide * wide }, (_, at) => getStampedTile(GRASS, at % wide, Math.floor(at / wide))),
        blends: new Uint32Array(wide * wide).fill(1),
        extraBlends: new Uint32Array(wide * wide),
        cliffs: new Uint32Array(wide * wide).fill(2),
        textureClasses: CLASSES,
        blendRecords: [held] as MapBlendRecord[],
        cliffRecords: [],
      };
      const before = { tiles: textures.tiles.slice(), blends: textures.blends.slice(), cliffs: textures.cliffs.slice() };
      const terrain = { textures, verticalScale: 1, passability: { version: 18, planes: 6, flags: new Uint8Array(wide * wide) } } as unknown as TerrainView;
      const sent: TerrainPatch[] = [];
      const paint = createTexturePaint({
        brush: { size: 3, strength: 0.3, softEdge: 0.5, shape: 'square', falloff: 'smooth' },
        getHeights: () => heights,
        getTerrain: () => terrain,
        getEditRefusal: () => undefined,
        getTextureClass: () => 1,
        getEdge: () => 'soft',
        onPicked: () => {},
        send: (patch) => sent.push(patch),
        onChange: () => {},
      });
      const stroke = () => {
        paint.begin([6, 6], false);
        for (const at of [[6, 6], [14, 15], [17, 17], [25, 30], [33, 33]] as const) {
          paint.dab([at[0], at[1]], false);
        }
      };

      stroke();
      paint.cancel();
      assert.deepStrictEqual({ tiles: textures.tiles, blends: textures.blends, cliffs: textures.cliffs }, before);
      assert.strictEqual(textures.blendRecords.length, 1);

      stroke();
      paint.end([33, 33]);

      const [patch] = sent;
      const { x, y, width } = patch.rect;

      Array.from(patch.cliffs!).forEach((value, at) => {
        const index = (y + Math.floor(at / width)) * wide + x + (at % width);

        assert.strictEqual(value, textures.tiles[index] === before.tiles[index] ? 2 : 0, `cliff at ${index}`);
      });
    });

    test('Apply to map paints every cell by the rules in one patch', () => {
      const samples = Uint16Array.from({ length: size * size }, (_, at) => Math.floor(at / size) * 2);
      const { paint, textures, sent } = setup('soft', samples);
      const said = paint.paintMap([
        { condition: 'heightBelow', value: 3, textureClass: 2 },
        { condition: 'heightAbove', value: 9, textureClass: 1 },
      ]);
      const layout = createTileLayout(CLASSES);
      const classAt = (x: number, y: number) => layout.getCell(textures.tiles[y * size + x])!.textureClass;

      assert.strictEqual(said, 'Auto-paint map');
      assert.strictEqual(sent.length, 1);
      assert.deepStrictEqual(sent[0][0].rect, { x: 0, y: 0, width: size, height: size });
      assert.deepStrictEqual([classAt(0, 0), classAt(0, 3), classAt(0, 6)], [2, 0, 1]);
      assert.ok(sent[0][0].blendRecords!.records.length > 0);
      assert.match(paint.paintMap([]), /Add an auto-paint rule/);
    });
  });

  suite('records in the terrain store', () => {
    const buildMap = () =>
      parseMap(
        buildTerrainMap(2, 2, [], [
          {
            name: 'BlendTileData',
            version: 18,
            payload: buildBlendTilePayload(18, {
              width: 2,
              height: 2,
              tiles: [0, 1, 16, 17],
              blends: [1, 0, 0, 0],
              classes: [GRASS, ROCK],
              blendRecords: [{ tile: 16, vertical: true }],
              cliffRecords: [{ tile: 16, uvs: [0, 1, 0.5, 1, 0.5, 0.5, 0, 0.5] }],
            }),
          },
        ]),
      );
    const record = (tile: number): MapBlendRecord => ({ tile, horizontal: true, vertical: false, rightDiagonal: false, leftDiagonal: false, inverted: false, longDiagonal: 0, customEdgeClass: -1 });

    test('a patch adds its records after the map\'s, the cliff records kept, and a save writes them', () => {
      const map = buildMap();
      const edited = applyMapEdit(map, { kind: 'terrainPatch', rect: { x: 1, y: 0, width: 1, height: 1 }, blends: [2], blendRecords: { from: 1, records: [record(17)] } });
      const read = parseMap(writeMap(edited));

      assert.deepStrictEqual(read.blendTiles!.blendRecords.map((each) => each.tile), [16, 17]);
      assert.deepStrictEqual([...read.blendTiles!.blends], [1, 2, 0, 0]);
      assert.strictEqual(read.blendTiles!.cliffRecords.length, 1);
      assert.deepStrictEqual(edited.blendTiles!.blendRecords.map((each) => each.tile), [16, 17], 'the edited map shows the added record before a save');
    });

    test('a save drops the added records no cell names, never the map\'s own, and moves the cells\' indexes', () => {
      const map = buildMap();
      const edited = applyMapEdit(map, {
        kind: 'terrainPatch',
        rect: { x: 1, y: 0, width: 1, height: 1 },
        blends: [3],
        blendRecords: { from: 1, records: [record(17), record(18)] },
      });
      const read = parseMap(writeMap(edited));

      assert.deepStrictEqual(read.blendTiles!.blendRecords.map((each) => each.tile), [16, 18]);
      assert.deepStrictEqual([...read.blendTiles!.blends], [1, 2, 0, 0]);

      const cleared = parseMap(writeMap(applyMapEdit(map, { kind: 'terrainPatch', rect: { x: 0, y: 0, width: 1, height: 1 }, blends: [0] })));

      assert.strictEqual(cleared.blendTiles!.blendRecords.length, 1);
    });

    test('an unedited store writes the chunk back byte for byte', () => {
      const map = buildMap();
      const chunk = findChunk(map.chunks, 'BlendTileData')!;

      assert.deepStrictEqual(writeBlendTileData(getMapTerrain(map)), map.body.subarray(chunk.start, chunk.end));
    });

    test('a patch made against another record count, a malformed record or an index past the records is refused', () => {
      const map = buildMap();
      const rect = { x: 1, y: 0, width: 1, height: 1 };

      assert.throws(() => applyMapEdit(map, { kind: 'terrainPatch', rect, blends: [2], blendRecords: { from: 0, records: [record(17)] } }), /made against 0 records/);
      assert.throws(
        () => applyMapEdit(map, { kind: 'terrainPatch', rect, blends: [2], blendRecords: { from: 1, records: [{ ...record(17), vertical: true }] } }),
        /one direction/,
      );
      assert.throws(() => applyMapEdit(map, { kind: 'terrainPatch', rect, blends: [3], blendRecords: { from: 1, records: [record(17)] } }), /names blend record 3/);
    });

    test('the tail\'s records read back as appended, the count one more than the records', () => {
      const tail = getMapTerrain(buildMap()).blend!.tail;
      const after = appendBlendRecords(tail, 1, [record(20)], 0xffffffff);

      assert.strictEqual(findBlendRecords(after).count, 2);
      assert.strictEqual(new DataView(after.buffer).getInt32(4, true), 3);
      assert.deepStrictEqual(readBlendRecords(after)[1], record(20));
      assert.strictEqual(appendBlendRecords(tail, 1, [], 0xffffffff), tail);
      assert.throws(() => appendBlendRecords(tail, 1, [record(20)], 1), /at most 1/);
    });

    test('an undo brings the page\'s records back to the map\'s', () => {
      const map = buildMap();
      const edited = applyMapEdit(map, { kind: 'terrainPatch', rect: { x: 1, y: 0, width: 1, height: 1 }, blends: [2], blendRecords: { from: 1, records: [record(17)] } });

      const message = diffTerrain(edited, map)!;

      assert.deepStrictEqual(message.blendRecords, { from: 1, records: [] });
      assert.deepStrictEqual(diffTerrain(map, edited)!.blendRecords!.records.map((each) => each.tile), [17]);
    });
  });
});
