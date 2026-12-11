import * as assert from 'assert';
import type { MapCliffRecord, MapTextureClass } from '../../formats/map/mapBlendTiles';
import type { TerrainPatch } from '../../formats/map/mapTerrain';
import { buildCliffRecords, setCliffTexture } from '../../game/terrain/cliffRecords';
import { createTileLayout } from '../../game/terrain/tileLayout';
import { createCliffFacePaint } from '../../webview/map/brush/cliffFacePaint';
import { getCliffTexturePatch, relayCliffRecords, relaySculptedCliffRecords, type CliffCells } from '../../webview/map/brush/terrainSculpt';
import { createTexturePaint } from '../../webview/map/brush/texturePaint';
import type { HeightsView, TerrainView } from '../../webview/map/protocol';

const GRASS: MapTextureClass = { firstTile: 0, tileCount: 16, width: 4, name: 'GrassA' };
const ROCK: MapTextureClass = { firstTile: 16, tileCount: 16, width: 4, name: 'RockB' };
const CLIFF: MapTextureClass = { firstTile: 32, tileCount: 16, width: 4, name: 'CliffC' };
const CLASSES = [GRASS, ROCK, CLIFF];
const SIZE = 12;
const FACE = 768;
const BRUSH = { size: 1, strength: 1, softEdge: 0, shape: 'square', falloff: 'hard' } as const;

const recordOf = (entry: MapTextureClass, mark: number): MapCliffRecord => ({ tile: entry.firstTile << 2, uvs: [mark, 0, 1, 0, 1, 1, 0, 1], flip: 0, unknown: 0 });

const createPage = () => {
  const samples = new Uint16Array(SIZE * SIZE).fill(100);
  const cells: CliffCells = { tiles: new Uint16Array(SIZE * SIZE), cliffs: new Uint32Array(SIZE * SIZE), textureClasses: CLASSES, cliffRecords: [] };
  const heights: HeightsView = { width: SIZE, height: SIZE, border: 0, boundaries: [], samples };
  const textures = { ...cells, blends: new Uint32Array(SIZE * SIZE), extraBlends: new Uint32Array(SIZE * SIZE), blendRecords: [] };
  const terrain = { textures, verticalScale: 1, passability: { version: 18, planes: 6, flags: new Uint8Array(SIZE * SIZE) } } as unknown as TerrainView;

  cells.cliffs = textures.cliffs;
  cells.cliffRecords = textures.cliffRecords as MapCliffRecord[];
  return { grid: { width: SIZE, height: SIZE, samples }, cells, heights, terrain, layout: createTileLayout(CLASSES) };
};

const raiseNorth = (samples: Uint16Array, row: number, rise: number) => {
  for (let at = row * SIZE; at < SIZE * SIZE; at++) {
    samples[at] += rise;
  }
};

suite('Cliff texture', () => {
  test('setting the cliff texture moves the first record of its class to the front and the cells follow their records', () => {
    const records = [recordOf(GRASS, 0.1), recordOf(ROCK, 0.2), recordOf(CLIFF, 0.3), recordOf(ROCK, 0.4)];
    const cliffs = Uint32Array.from([0, 1, 2, 3, 4, 9]);
    const set = setCliffTexture(cliffs, records, CLASSES, 2);

    assert.deepStrictEqual(set.records, [records[2], records[0], records[1], records[3]]);
    assert.deepStrictEqual(Array.from(set.cliffs), [0, 2, 3, 1, 4, 0]);
    Array.from(cliffs).forEach((index, at) => index && index <= records.length && assert.strictEqual(set.records[set.cliffs[at] - 1], records[index - 1]));

    const added = setCliffTexture(Uint32Array.from([1, 2]), records.slice(0, 2), CLASSES, 2);

    assert.strictEqual(added.records.length, 3);
    assert.strictEqual(added.records[0].tile >> 2, CLIFF.firstTile);
    assert.deepStrictEqual(Array.from(added.cliffs), [2, 3]);
    assert.strictEqual(added.records[1], records[0]);
  });

  test('a cliff texture of None takes every record and every index away, and strokes of the session lay none again', () => {
    const { grid, cells, layout } = createPage();

    raiseNorth(grid.samples, 5, FACE);
    relayCliffRecords(grid, cells, layout, { x: 0, y: 0, width: SIZE - 1, height: SIZE - 1 });
    assert.ok(cells.cliffRecords.length > 0);

    const patch = getCliffTexturePatch(SIZE, SIZE, cells, undefined)!;

    assert.deepStrictEqual(patch.cliffRecords, []);
    assert.ok(Array.from(patch.cliffs!).every((index) => index === 0));
    assert.deepStrictEqual(patch.rect, { x: 0, y: 4, width: SIZE - 1, height: 1 });

    cells.cliffRecords.length = 0;
    (cells.cliffs as Uint32Array).fill(0);
    cells.isCliffTextureCleared = true;
    assert.strictEqual(relayCliffRecords(grid, cells, layout, { x: 0, y: 0, width: SIZE - 1, height: SIZE - 1 }), undefined);
    assert.ok(Array.from(cells.cliffs).every((index) => index === 0));
  });

  test('records laid on a map take the lead class the caller names over the class most cells take', () => {
    const heights = Array.from({ length: 8 * 3 }, (_, at) => Math.floor(at / 8) * 512);
    const built = buildCliffRecords({ width: 8, height: 3, heights, classes: CLASSES, getCliffClass: (x) => (x < 2 ? 2 : x > 2 ? 1 : undefined), leadClass: 2 });

    assert.strictEqual(built.records[0].tile >> 2, CLIFF.firstTile);
  });

  test('a steep cell without a record keeps none through a height stroke that did not move its corners', () => {
    const { grid, cells, layout } = createPage();
    const rect = { x: 0, y: 0, width: SIZE - 1, height: SIZE - 1 };

    raiseNorth(grid.samples, 5, FACE);
    relayCliffRecords(grid, cells, layout, rect);
    cells.cliffs[4 * SIZE + 2] = 0;

    const before = Uint16Array.from(grid.samples);

    for (let y = 0; y < SIZE; y++) {
      grid.samples[y * SIZE + 8] += 4;
    }
    relaySculptedCliffRecords(grid, before, cells, layout, { x: 1, y: 2, width: 9, height: 5 });

    assert.strictEqual(cells.cliffs[4 * SIZE + 2], 0, 'the unmoved cell stays without a record');
    assert.ok(cells.cliffs[4 * SIZE + 7] > 0 && cells.cliffs[4 * SIZE + 8] > 0, 'the moved cells take records');
  });

  test('a face No cliff face took away stays away through a texture stroke that did not paint it', () => {
    const { grid, cells, heights, terrain, layout } = createPage();
    const sent: [TerrainPatch, string][] = [];
    const host = {
      brush: { ...BRUSH },
      getHeights: () => heights,
      getTerrain: () => terrain,
      getEditRefusal: () => undefined,
      send: (patch: TerrainPatch, label: string) => sent.push([patch, label]),
      onChange: () => {},
    };
    const faces = createCliffFacePaint({ ...host, isAdding: () => false });
    const paint = createTexturePaint({ ...host, getTextureClass: () => 1, onPicked: () => {} });

    raiseNorth(grid.samples, 5, FACE);
    relayCliffRecords(grid, cells, layout, { x: 0, y: 0, width: SIZE - 1, height: SIZE - 1 });
    faces.begin([2, 4], false);
    faces.dab([2, 4], false);
    faces.end([2, 4]);
    assert.deepStrictEqual(
      [1, 2, 3].map((x) => cells.cliffs[4 * SIZE + x]),
      [0, 0, 0],
    );
    assert.strictEqual(sent[0][1], 'Remove cliff faces');

    faces.begin([2, 4], true);
    faces.dab([2, 4], true);
    faces.end([2, 4]);
    assert.ok(cells.cliffs[4 * SIZE + 2] > 0);
    faces.begin([2, 4], false);
    faces.dab([2, 4], false);
    faces.end([2, 4]);

    paint.begin([5, 4], false);
    paint.dab([5, 4], false);
    paint.end([5, 4]);
    assert.strictEqual(cells.cliffs[4 * SIZE + 3], 0, 'the cell the stroke reached but did not paint stays without a record');
    assert.ok(cells.cliffs[4 * SIZE + 5] > 0, 'the painted steep cell takes a record');
  });
});
