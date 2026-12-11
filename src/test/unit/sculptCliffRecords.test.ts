import * as assert from 'assert';
import type { MapCliffRecord, MapTextureClass } from '../../formats/map/mapBlendTiles';
import { buildNewMapBody, DEFAULT_BASE_HEIGHT } from '../../formats/map/mapBuilder';
import { applyMapEdit } from '../../formats/map/mapEdit';
import { parseMapBody } from '../../formats/map/mapFile';
import { readTerrainField } from '../../formats/map/mapTerrain';
import type { TerrainPatch } from '../../formats/map/mapTerrain';
import { getMapTerrain } from '../../formats/map/mapTerrainEdit';
import { diffTerrain } from '../../features/map/terrainSync';
import { rebuildCliffRecords } from '../../game/terrain/cliffRecords';
import { createTileLayout } from '../../game/terrain/tileLayout';
import { relayCliffRecords, type CliffCells } from '../../webview/map/brush/terrainSculpt';
import { createTexturePaint } from '../../webview/map/brush/texturePaint';
import { createTerrainEdits } from '../../webview/map/terrainEdits';
import type { HeightsView, TerrainView } from '../../webview/map/protocol';

const GRASS: MapTextureClass = { firstTile: 0, tileCount: 16, width: 4, name: 'GrassA' };
const ROCK: MapTextureClass = { firstTile: 16, tileCount: 16, width: 4, name: 'RockB' };
const SIZE = 12;
const FACE = 768;

const createPage = () => {
  const samples = new Uint16Array(SIZE * SIZE).fill(100);
  const cells: CliffCells = {
    tiles: new Uint16Array(SIZE * SIZE),
    cliffs: new Uint32Array(SIZE * SIZE),
    textureClasses: [GRASS, ROCK],
    cliffRecords: [],
  };

  return { grid: { width: SIZE, height: SIZE, samples }, cells, layout: createTileLayout(cells.textureClasses) };
};

const raiseNorth = (samples: Uint16Array, row: number, rise: number) => {
  for (let y = row; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      samples[y * SIZE + x] += rise;
    }
  }
};

const countNamed = (cliffs: ArrayLike<number>) => Array.from(cliffs).filter((index) => index > 0).length;

suite('Sculpted cliff records', () => {
  test('a stroke that raises a face gives its cells records, and flattening it takes them away', () => {
    const { grid, cells, layout } = createPage();
    const rect = { x: 2, y: 3, width: 6, height: 4 };

    raiseNorth(grid.samples, 5, FACE);

    const raised = relayCliffRecords(grid, cells, layout, rect)!;

    assert.ok(raised, 'the raised face changed the records');
    assert.strictEqual(countNamed(raised.cliffs!), 6);
    assert.strictEqual(raised.cliffRecords!.length, 6);
    assert.strictEqual(countNamed(cells.cliffs), 6);
    assert.ok(cells.cliffs[4 * SIZE + 2] > 0 && cells.cliffs[3 * SIZE + 2] === 0 && cells.cliffs[4 * SIZE + 8] === 0);
    assert.deepStrictEqual(cells.cliffRecords, raised.cliffRecords);

    raiseNorth(grid.samples, 5, -FACE);

    const flattened = relayCliffRecords(grid, cells, layout, rect)!;

    assert.ok(flattened, 'the flattened face changed the records');
    assert.strictEqual(countNamed(cells.cliffs), 0);
    assert.strictEqual(cells.cliffRecords.length, 1);
    assert.strictEqual(relayCliffRecords(grid, cells, layout, rect), undefined);
  });

  test('records the cells outside the rectangle name keep their indexes, and the rectangle takes the freed ones', () => {
    const { grid, cells } = createPage();

    raiseNorth(grid.samples, 5, FACE);

    const whole = rebuildCliffRecords(
      { width: SIZE, height: SIZE, heights: grid.samples, classes: cells.textureClasses, getCliffClass: () => 0 },
      cells.cliffs,
      [],
      { x: 0, y: 0, width: SIZE, height: SIZE },
    );
    const before = whole.records;
    const cliffs = Uint32Array.from(whole.cliffs);
    const rebuilt = rebuildCliffRecords(
      { width: SIZE, height: SIZE, heights: grid.samples, classes: cells.textureClasses, getCliffClass: (x) => (x >= 6 ? 1 : 0) },
      cliffs,
      before,
      { x: 6, y: 3, width: 6, height: 3 },
    );

    for (let x = 0; x < 6; x++) {
      assert.strictEqual(rebuilt.records[cliffs[4 * SIZE + x] - 1], before[cliffs[4 * SIZE + x] - 1], `cell ${x} kept its record`);
    }
    for (let x = 6; x < SIZE - 1; x++) {
      const index = rebuilt.cliffs[(4 - 3) * 6 + x - 6];

      assert.ok(index > 0 && index <= before.length, `cell ${x} reuses a freed index`);
      assert.strictEqual(rebuilt.records[index - 1].tile, ROCK.firstTile << 2);
    }
    assert.strictEqual(rebuilt.records.length, before.length);
    assert.strictEqual(rebuilt.records[0], before[0]);
  });

  test('painting across a face leaves the cells that show it as they were, and the steep cells without one take the paint and no face', () => {
    const { grid, cells, layout } = createPage();
    const heights: HeightsView = { width: SIZE, height: SIZE, border: 0, boundaries: [], samples: grid.samples };
    const textures = { ...cells, blends: new Uint32Array(SIZE * SIZE), extraBlends: new Uint32Array(SIZE * SIZE), blendRecords: [] };
    const terrain = { textures, verticalScale: 1, passability: { version: 18, planes: 6, flags: new Uint8Array(SIZE * SIZE) } } as unknown as TerrainView;
    const sent: TerrainPatch[] = [];
    const paint = createTexturePaint({
      brush: { size: 2, strength: 1, softEdge: 0, shape: 'square', falloff: 'hard' },
      getHeights: () => heights,
      getTerrain: () => terrain,
      getEditRefusal: () => undefined,
      getTextureClass: () => 1,
      onPicked: () => {},
      send: (patch) => sent.push(patch),
      onChange: () => {},
    });

    raiseNorth(grid.samples, 5, FACE);
    relayCliffRecords(grid, cells, layout, { x: 0, y: 0, width: SIZE - 1, height: SIZE - 1 });
    cells.cliffs[4 * SIZE + 5] = 0;
    cells.cliffs[4 * SIZE + 6] = 0;

    const before = { tiles: Array.from(cells.tiles), cliffs: Array.from(cells.cliffs), records: [...cells.cliffRecords] };

    assert.ok(before.cliffs[4 * SIZE + 4] > 0 && before.cliffs[4 * SIZE + 7] > 0, 'the face shows where the stroke reaches');

    paint.begin([6, 4], false);
    paint.dab([6, 4], false);
    paint.end([6, 4]);

    const [patch] = sent;
    const row = (values: ArrayLike<number>) => [4, 5, 6, 7].map((x) => values[4 * SIZE + x]);

    assert.deepStrictEqual(row(cells.tiles).map((tile) => layout.getCell(tile)?.textureClass), [0, 1, 1, 0], 'the face keeps its grass, the stretched cells take rock');
    assert.deepStrictEqual(row(cells.cliffs), [before.cliffs[4 * SIZE + 4], 0, 0, before.cliffs[4 * SIZE + 7]]);
    assert.deepStrictEqual([row(cells.tiles)[0], row(cells.tiles)[3]], [before.tiles[4 * SIZE + 4], before.tiles[4 * SIZE + 7]]);
    assert.strictEqual(layout.getCell(cells.tiles[3 * SIZE + 6])?.textureClass, 1, 'the flat ground below takes rock');
    assert.deepStrictEqual(cells.cliffRecords, before.records);
    assert.ok(cells.cliffRecords.every((record, at) => record === before.records[at]));
    assert.strictEqual(patch.cliffRecords, undefined);
  });

  test("a patch's cliff records reach the map, and undo and redo bring the page's records back with the cells", () => {
    const map = parseMapBody(
      buildNewMapBody({
        width: 50,
        height: 50,
        border: 2,
        baseTexture: { name: 'GrassTest01', width: 4 },
        baseHeight: DEFAULT_BASE_HEIGHT,
        players: 0,
        weather: 0,
        mapName: 'Map:Test',
        factions: [],
        factionSides: new Map(),
      }),
      'ear',
    );
    const record: MapCliffRecord = { tile: 0, uvs: [0.5, 0.25, 0.65625, 0.25, 0.65625, -0.0625, 0.5, -0.0625], flip: 1, unknown: 0 };
    const rect = { x: 3, y: 4, width: 2, height: 1 };
    const sculpted = applyMapEdit(map, { kind: 'terrainPatch', rect, heights: [400, 400], cliffs: [1, 1], cliffRecords: [record] });

    assert.deepStrictEqual(sculpted.blendTiles!.cliffRecords, [record]);
    assert.strictEqual(readTerrainField(getMapTerrain(sculpted), 'cliffs')![4 * map.heights!.width + 3], 1);

    const undo = diffTerrain(sculpted, map)!;
    const redo = diffTerrain(map, sculpted)!;

    assert.deepStrictEqual(undo.cliffRecords, []);
    assert.deepStrictEqual(redo.cliffRecords, [record]);
    assert.strictEqual(diffTerrain(sculpted, applyMapEdit(sculpted, { kind: 'terrainPatch', rect, heights: [500, 500] }))!.cliffRecords, undefined);

    const width = map.heights!.width;
    const heights: HeightsView = { width, height: map.heights!.height, border: 2, boundaries: [], samples: new Uint16Array(width * map.heights!.height) };
    const pageRecords: MapCliffRecord[] = [record];
    const cellCount = width * map.heights!.height;
    const terrain = {
      textures: { tiles: new Uint16Array(cellCount), blends: new Uint32Array(cellCount), extraBlends: new Uint32Array(cellCount), cliffs: new Uint32Array(cellCount), cliffRecords: pageRecords, blendRecords: [] },
    } as unknown as TerrainView;
    const edits = createTerrainEdits({ getHeights: () => heights, getTerrain: () => terrain, post: () => undefined, onChange: () => undefined, onRefused: () => undefined });

    edits.receive(undo);
    assert.deepStrictEqual(pageRecords, []);
    edits.receive(redo);
    assert.deepStrictEqual(pageRecords, [record]);
    assert.strictEqual(terrain.textures!.cliffs[4 * width + 3], 1);
  });
});
