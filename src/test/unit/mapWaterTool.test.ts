import * as assert from 'assert';
import { parseMap } from '../../formats/map/mapFile';
import { applyMapEdit } from '../../formats/map/mapEdit';
import type { MapRiver, MapStandingWater, MapStandingWave } from '../../formats/map/mapWater';
import { DEFAULT_LAKE, DEFAULT_RIVER, DEFAULT_WAVE } from '../../formats/map/mapWaterEdit';
import { diffWater, isWaterLookChanged } from '../../features/map/waterSync';
import type { TerrainView } from '../../webview/map/protocol';
import {
  buildRiverLines,
  buildWaterAdd,
  buildWaterDelete,
  buildWaterFieldsSet,
  buildWaterReshape,
  findWaterHandle,
  getHandledWater,
  getNewLakeHeight,
  LAKE_CLEARANCE,
  listOutlinedRivers,
  isSelfCrossing,
  pickWaterName,
  TOO_FEW_WATER_POINTS,
} from '../../webview/map/waterEdits';
import { buildStandingWaterPayload, buildTerrainMap } from './mapSynth';

const EXTENT = [0, 0, 1000, 1000] as const;

const lake = (name: string, points: [number, number][], height = 40): MapStandingWater => ({ ...DEFAULT_LAKE, id: 1, name, points, height });
const river = (name: string, lines: MapRiver['lines']): MapRiver => ({ ...DEFAULT_RIVER, id: 1, name, lines, height: 30 });
const wave = (points: [number, number][]): MapStandingWave => ({ ...DEFAULT_WAVE, id: 1, name: 'Waves 1', points });

const terrainOf = (water: MapStandingWater[], rivers: MapRiver[] = [], waves: MapStandingWave[] = []): TerrainView => ({
  verticalScale: 1,
  textures: undefined,
  water,
  rivers,
  waves,
  lights: undefined,
  objectLights: undefined,
  overbright: undefined,
  environment: undefined,
});

suite('Map water tool edits', () => {
  test('a river is built square to its centre line, as wide as asked, bank a on the left of the flow', () => {
    const lines = buildRiverLines([[0, 0], [100, 0], [100, 100]], [20, 40, 60]);

    assert.deepStrictEqual(lines[0], { a: [0, 10], b: [0, -10] });
    assert.deepStrictEqual(lines[1].a.map(Math.round), [86, 14]);
    assert.deepStrictEqual(lines[2], { a: [70, 100], b: [130, 100] });
  });

  test('an outline that crosses itself is found, a plain one and one sharing only a corner are not', () => {
    assert.strictEqual(isSelfCrossing([[0, 0], [10, 0], [0, 10], [10, 10]]), true);
    assert.strictEqual(isSelfCrossing([[0, 0], [10, 0], [10, 10], [0, 10]]), false);
    assert.strictEqual(isSelfCrossing([[0, 0], [10, 0], [5, 8]]), false);
  });

  test('a new lake, river or wave line needs enough points on the map, and is named after the next number free', () => {
    const terrain = terrainOf([lake('Lake 1', [[0, 0], [1, 0], [0, 1]]), lake('Lake 3', [[0, 0], [1, 0], [0, 1]])]);

    assert.strictEqual(pickWaterName(terrain, 'lake'), 'Lake 4');
    assert.strictEqual(pickWaterName(terrain, 'wave'), 'Waves 1');
    assert.deepStrictEqual(buildWaterAdd(terrain, 'lake', { points: [[0, 0], [10, 0]], height: 5 }, EXTENT), { refusal: TOO_FEW_WATER_POINTS.lake });
    assert.match(String((buildWaterAdd(terrain, 'wave', { points: [[0, 0], [2000, 0]] }, EXTENT) as { refusal: string }).refusal), /Outside the map/);
    assert.deepStrictEqual(buildWaterAdd(terrain, 'lake', { points: [[0.123, 0], [10, 0], [5, 9.999]], height: 5 }, EXTENT), {
      edits: [{ kind: 'waterAdd', target: 'lake', fields: { points: [[0.12, 0], [10, 0], [5, 10]], height: 5, name: 'Lake 4' } }],
      label: 'Add lake Lake 4',
    });
    assert.deepStrictEqual(
      buildWaterAdd(terrain, 'river', { lines: buildRiverLines([[10, 10]], [20]), height: 5 }, EXTENT),
      { refusal: TOO_FEW_WATER_POINTS.river },
    );
  });

  test('reshaping, setting fields and deleting are labelled after the body', () => {
    const terrain = terrainOf([lake('Mere', [[0, 0], [10, 0], [0, 10]])], [river('', [{ a: [0, 0], b: [10, 0] }, { a: [0, 9], b: [10, 9] }])], [wave([[0, 0], [5, 5]])]);

    assert.strictEqual(
      (buildWaterReshape(terrain, { target: 'lake', index: 0 }, { points: [[0, 0], [20, 0], [0, 10]] }, 'movePoint', EXTENT) as { label: string }).label,
      'Move point of Mere',
    );
    assert.strictEqual(
      (buildWaterReshape(terrain, { target: 'river', index: 0 }, { lines: [{ a: [0, 0], b: [10, 0] }, { a: [0, 9], b: [12, 9] }] }, 'width', EXTENT) as { label: string }).label,
      'Change width of River 1',
    );
    assert.deepStrictEqual(buildWaterReshape(terrain, { target: 'wave', index: 0 }, { points: [[0, 0]] }, 'removePoint', EXTENT), { refusal: TOO_FEW_WATER_POINTS.wave });
    assert.deepStrictEqual(buildWaterFieldsSet(terrain, { target: 'lake', index: 0 }, { height: 34 }), {
      edits: [{ kind: 'waterSet', target: 'lake', index: 0, fields: { height: 34 } }],
      label: 'Set water height of Mere to 34',
    });
    assert.strictEqual(buildWaterFieldsSet(terrain, { target: 'river', index: 0 }, { name: 'Ford' }).label, 'Rename river to Ford');
    assert.strictEqual(buildWaterFieldsSet(terrain, { target: 'wave', index: 0 }, { settings: { finalWidth: 30 } }).label, 'Change Waves 1');
    assert.deepStrictEqual(buildWaterDelete(terrain, [{ target: 'lake', index: 0 }]), {
      edits: [{ kind: 'waterDelete', target: 'lake', index: 0 }],
      label: 'Delete lake Mere',
    });
  });

  test('the one water body selected shows handles: a point, a river bank, an edge\'s middle, the Move handle', () => {
    const terrain = terrainOf([lake('Mere', [[0, 0], [100, 0], [0, 100]])], [river('Ford', [{ a: [200, 0], b: [300, 0] }, { a: [200, 100], b: [300, 100] }])]);
    const toClient = (x: number, y: number): [number, number] => [x, y];

    assert.deepStrictEqual(getHandledWater(new Set(['water:0']), terrain), { target: 'lake', index: 0 });
    assert.strictEqual(getHandledWater(new Set(['water:0', 'river:0']), terrain), undefined);
    assert.strictEqual(getHandledWater(new Set(['water:5']), terrain), undefined);
    assert.deepStrictEqual(findWaterHandle(terrain, { target: 'lake', index: 0 }, toClient, [101, 2]), { kind: 'vertex', at: 1 });
    assert.deepStrictEqual(findWaterHandle(terrain, { target: 'lake', index: 0 }, toClient, [50, 51]), { kind: 'midpoint', at: 1 });
    assert.deepStrictEqual(findWaterHandle(terrain, { target: 'lake', index: 0 }, toClient, [33, 33]), { kind: 'centre' });
    assert.deepStrictEqual(findWaterHandle(terrain, { target: 'river', index: 0 }, toClient, [250, 1]), { kind: 'vertex', at: 0 });
    assert.deepStrictEqual(findWaterHandle(terrain, { target: 'river', index: 0 }, toClient, [299, 100]), { kind: 'bank', at: 1, side: 'b' });
    assert.deepStrictEqual(findWaterHandle(terrain, { target: 'river', index: 0 }, toClient, [250, 50]), { kind: 'midpoint', at: 0 });
  });
});

suite('Map water sync', () => {
  const build = () =>
    parseMap(
      buildTerrainMap(2, 2, [], [{ name: 'StandingWaterAreas', version: 2, payload: buildStandingWaterPayload([{ name: 'Lake', height: 40, points: [[0, 0], [9, 0], [0, 9]] }]) }]),
    );

  test('the page is sent the water only when a water chunk changed, and its assets when it names a new texture', () => {
    const before = build();
    const moved = applyMapEdit(before, { kind: 'waterSet', target: 'lake', index: 0, fields: { height: 41 } });
    const retextured = applyMapEdit(moved, { kind: 'waterSet', target: 'lake', index: 0, fields: { bumpTexture: 'Other.tga' } });

    assert.strictEqual(diffWater(before, build()), undefined);
    assert.strictEqual(diffWater(before, moved)?.water[0].height, 41);
    assert.strictEqual(isWaterLookChanged(before, moved), false);
    assert.strictEqual(isWaterLookChanged(moved, retextured), true);

    const withRiver = applyMapEdit(before, {
      kind: 'waterAdd',
      target: 'river',
      fields: { lines: [{ a: [0, 0], b: [1, 0] }, { a: [0, 5], b: [1, 5] }] },
    });

    assert.strictEqual(diffWater(before, withRiver)?.rivers.length, 1);
  });

  test('a new lake sits just above the highest ground inside its outline, not the ground under its first point', () => {
    const ground = (x: number, y: number) => (x > 900 ? 500 : Math.hypot(x - 250, y - 250) < 40 ? 70 : x / 100);
    const outline: [number, number][] = [[100, 100], [400, 100], [400, 400], [100, 400]];

    assert.strictEqual(getNewLakeHeight(outline, ground), 70 + LAKE_CLEARANCE);
    assert.strictEqual(getNewLakeHeight(outline, () => 12.4), 13 + LAKE_CLEARANCE);
    assert.strictEqual(getNewLakeHeight(outline, () => undefined), 0);
    let reads = 0;

    getNewLakeHeight([[0, 0], [1e6, 0], [1e6, 1e6], [0, 1e6]], () => (reads++, 1));
    assert.ok(reads < 70000, `${reads} reads`);
  });

  test('every river is outlined while the River tool is on, else only the selected ones', () => {
    const lines: MapRiver['lines'] = [{ a: [0, 0], b: [0, 80] }, { a: [100, 0], b: [100, 80] }];
    const terrain = terrainOf([lake('Lake 1', [[0, 0], [10, 0], [10, 10]])], [river('A', lines), river('B', lines), river('C', lines)]);
    const selection = new Set(['river:2', 'water:0', 'river:7'] as const);

    assert.deepStrictEqual(listOutlinedRivers(new Set(), terrain, true), [0, 1, 2]);
    assert.deepStrictEqual(listOutlinedRivers(selection, terrain, false), [2]);
    assert.deepStrictEqual(listOutlinedRivers(new Set(), terrain, false), []);
  });
});
