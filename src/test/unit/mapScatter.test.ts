import './provideRetailUsage';
import * as assert from 'assert';
import { DEFAULT_OBJECT_LIMITS } from '../../formats/map/mapCheck';
import type { MapEdit } from '../../formats/map/mapEdit';
import { applyMapEdit } from '../../formats/map/mapEdit';
import { parseMap } from '../../formats/map/mapFile';
import { createObjectLimitTally } from '../../formats/map/objectLimitTally';
import { createRandom, getValueNoise, hashPoint } from '../../game/mapgen/noise';
import { samplePoissonDisc } from '../../game/mapgen/poisson';
import {
  DEFAULT_SCATTER_OPTIONS,
  MAX_BRUSH_ROWS,
  MAX_BRUSH_TEXT,
  createScatterRow,
  formatMapBrushes,
  makeUniqueBrushName,
  parseMapBrushes,
  readMapBrush,
} from '../../game/mapbrush/mapBrush';
import { pickWeighted } from '../../core/pickWeighted';
import type { ScatterOptions, MapBrush, ScatterRow } from '../../game/mapbrush/mapBrush';
import {
  createSpatialHash,
  getClusterFactor,
  getExpectedCount,
  getScatterWeight,
  planScatterDab,
  planScatterErase,
} from '../../webview/map/brush/scatter';
import type { ScatterDab, ScatterGround, ScatterPlacement } from '../../webview/map/brush/scatter';
import type { ObjectView } from '../../webview/map/protocol';
import { buildMap } from './mapSynth';

const loadPage = () => {
  const global = globalThis as { acquireVsCodeApi?: () => unknown };

  global.acquireVsCodeApi ??= () => ({ postMessage: () => undefined, getState: () => undefined, setState: () => undefined });
  /* eslint-disable @typescript-eslint/no-require-imports */
  return {
    ...(require('../../webview/map/scatterTool') as typeof import('../../webview/map/scatterTool')),
    ...(require('../../webview/map/state') as typeof import('../../webview/map/state')),
  };
  /* eslint-enable @typescript-eslint/no-require-imports */
};

const { buildScatterEdits, createScatterGround, labelScatter, state } = loadPage();

const FLAT: ScatterGround = { getHeight: () => 100, getSlope: () => 0, isWet: () => false, isOnRoad: () => false };

const options = (changes: Partial<ScatterOptions> = {}): ScatterOptions => ({ ...DEFAULT_SCATTER_OPTIONS, ...changes });

const row = (template: string, changes: Partial<ScatterRow> = {}): ScatterRow => ({ ...createScatterRow(template), ...changes });

const dab = (changes: Partial<ScatterDab> = {}): ScatterDab => ({
  centre: [1000, 1000],
  options: options(),
  rows: [row('Tree')],
  seed: 7,
  clusterSeed: 11,
  ground: FLAT,
  hash: createSpatialHash(),
  getClearance: () => 6,
  admit: () => undefined,
  maxCount: 2000,
  ...changes,
});

const minDistance = (points: readonly (readonly [number, number])[]): number => {
  let least = Infinity;

  for (let a = 0; a < points.length; a++) {
    for (let b = a + 1; b < points.length; b++) {
      least = Math.min(least, Math.hypot(points[a][0] - points[b][0], points[a][1] - points[b][1]));
    }
  }
  return least;
};

const toPoints = (placements: readonly ScatterPlacement[]) => placements.map((placement): [number, number] => [placement.x, placement.y]);

suite('Map generator randomness', () => {
  test('PCG32 gives the reference stream for seed 42, stream 54', () => {
    const random = createRandom(42, 54);
    const first = Array.from({ length: 6 }, () => random.nextUint32().toString(16));

    assert.deepStrictEqual(first, ['a15c02b7', '7b47f409', 'ba1d3330', '83d2f293', 'bfa4784b', 'cbed606e']);
  });

  test('the same seed gives the same numbers and another seed others', () => {
    const a = createRandom(1234);
    const b = createRandom(1234);
    const c = createRandom(1235);
    const rolls = Array.from({ length: 50 }, () => a.next());

    assert.deepStrictEqual(Array.from({ length: 50 }, () => b.next()), rolls);
    assert.notDeepStrictEqual(Array.from({ length: 50 }, () => c.next()), rolls);
    assert.ok(rolls.every((roll) => roll >= 0 && roll < 1));
  });

  test('the point hash and value noise are stable and bounded', () => {
    assert.strictEqual(hashPoint(3, 4, 5), hashPoint(3, 4, 5));
    assert.notStrictEqual(hashPoint(3, 4, 5), hashPoint(4, 3, 5));

    for (let x = 0; x < 400; x += 7) {
      const value = getValueNoise(x, x * 0.7, 40, 9);

      assert.ok(value >= 0 && value <= 1);
    }
    assert.strictEqual(getValueNoise(80, 120, 40, 9), hashPoint(2, 3, 9) / 0x100000000);
  });
});

suite('Poisson-disk sampling', () => {
  test('keeps every point in the disc and no two closer than the spacing', () => {
    const points = samplePoissonDisc({ centre: [500, 500], radius: 200, spacing: 12 }, createRandom(5));

    assert.ok(points.length > 300, `${points.length} points`);
    assert.ok(points.every(([x, y]) => Math.hypot(x - 500, y - 500) <= 200 + 1e-9));
    assert.ok(minDistance(points) >= 12 - 1e-9);
  });

  test('lays the same points for the same seed and others for another', () => {
    const disc = { centre: [0, 0] as const, radius: 100, spacing: 10 };

    assert.deepStrictEqual(samplePoissonDisc(disc, createRandom(9)), samplePoissonDisc(disc, createRandom(9)));
    assert.notDeepStrictEqual(samplePoissonDisc(disc, createRandom(9)), samplePoissonDisc(disc, createRandom(10)));
  });

  test('packs the disc: no room is left for another point', () => {
    const points = samplePoissonDisc({ centre: [0, 0], radius: 80, spacing: 10 }, createRandom(3));
    const random = createRandom(4);
    let room = 0;

    for (let attempt = 0; attempt < 2000; attempt++) {
      const x = (random.next() * 2 - 1) * 70;
      const y = (random.next() * 2 - 1) * 70;

      if (Math.hypot(x, y) < 70 && points.every(([px, py]) => Math.hypot(px - x, py - y) >= 10)) {
        room++;
      }
    }
    assert.ok(room < 20, `${room} of 2000 random points found room`);
  });

  test('bounds its points and refuses a disc of no size', () => {
    assert.deepStrictEqual(samplePoissonDisc({ centre: [0, 0], radius: 0, spacing: 1 }, createRandom(1)), []);
    assert.strictEqual(samplePoissonDisc({ centre: [0, 0], radius: 1e6, spacing: 1, maxPoints: 50 }, createRandom(1)).length, 50);
  });
});

suite('Scatter brush', () => {
  test('lays about its density in a disc', () => {
    const settings = options({ size: 200, density: 6, edgeFalloff: 0 });
    const laid = planScatterDab(dab({ options: settings })).placements;
    const expected = (Math.PI * 200 * 200 * 6) / 10000;

    assert.ok(Math.abs(laid.length - expected) / expected < 0.2, `${laid.length} laid, ${expected.toFixed(0)} expected`);
  });

  test('is the same for the same seed', () => {
    assert.deepStrictEqual(planScatterDab(dab()).placements, planScatterDab(dab()).placements);
    assert.notDeepStrictEqual(planScatterDab(dab({ options: options({ size: 150 }) })).placements, planScatterDab(dab({ seed: 8, options: options({ size: 150 }) })).placements);
  });

  test('keeps the spacing between the objects it lays and those standing', () => {
    const hash = createSpatialHash();

    hash.insert({ x: 1000, y: 1000, clearance: 40, template: 'Castle', index: 0 });

    const laid = planScatterDab(dab({ hash, options: options({ size: 150, density: 40, spacing: 12 }) })).placements;

    assert.ok(laid.length > 50);
    assert.ok(minDistance(toPoints(laid)) >= 12 - 1e-9);
    assert.ok(laid.every((placement) => Math.hypot(placement.x - 1000, placement.y - 1000) >= 46 - 1e-9), 'clear of the castle');
  });

  test('fills a disc to its density and no further, however often it is laid', () => {
    const hash = createSpatialHash();
    const settings = options({ size: 150 });
    const laid = Array.from({ length: 6 }, (_, at) => planScatterDab(dab({ hash, seed: at, options: settings })).placements).flat();
    const weighted = laid.reduce((sum, placement) => sum + getScatterWeight(Math.hypot(placement.x - 1000, placement.y - 1000), settings), 0);
    const expected = getExpectedCount(settings);

    assert.ok(weighted > expected * 0.85 && weighted < expected + 1.5, `${weighted.toFixed(1)} weighted of ${expected.toFixed(1)}`);
  });

  test('lays fewer toward the rim with edge falloff', () => {
    const settings = options({ size: 200, density: 20, edgeFalloff: 100 });
    const laid = planScatterDab(dab({ options: settings })).placements;
    const inner = laid.filter((placement) => Math.hypot(placement.x - 1000, placement.y - 1000) < 100).length / (Math.PI * 100 * 100);
    const outer = laid.filter((placement) => Math.hypot(placement.x - 1000, placement.y - 1000) >= 150).length / (Math.PI * (200 * 200 - 150 * 150));

    assert.ok(inner > outer * 3, `inner ${inner}, outer ${outer} per unit²`);
    assert.ok(getExpectedCount(settings) < getExpectedCount({ ...settings, edgeFalloff: 0 }) * 0.6);
  });

  test('gathers objects where the clustering noise is high', () => {
    const settings = options({ size: 200, density: 10, edgeFalloff: 0, clustering: 100 });
    const laid = planScatterDab(dab({ options: settings })).placements;
    const factors = laid.map((placement) => getClusterFactor(placement.x, placement.y, 100, 11));
    const mean = factors.reduce((sum, factor) => sum + factor, 0) / factors.length;

    assert.ok(mean > 1.3, `mean cluster factor ${mean.toFixed(2)} at the laid objects`);
    assert.strictEqual(getClusterFactor(5, 5, 0, 11), 1);
  });

  test('refuses steep, high, low, wet and road ground', () => {
    const half = (test: (x: number) => boolean): ScatterGround => ({ ...FLAT, getSlope: (x) => (test(x) ? 45 : 0) });
    const steep = planScatterDab(dab({ ground: half((x) => x > 1000), options: options({ size: 150 }) })).placements;

    assert.ok(steep.length > 5 && steep.every((placement) => placement.x <= 1000), 'none on the steep half');

    const heights: ScatterGround = { ...FLAT, getHeight: (x) => x };
    const banded = planScatterDab(dab({ ground: heights, options: options({ size: 150, heightMin: 950, heightMax: 1050 }) })).placements;

    assert.ok(banded.length > 5 && banded.every((placement) => placement.x >= 950 && placement.x <= 1050), 'only within the heights');

    const wet = planScatterDab(dab({ ground: { ...FLAT, isWet: (_, y) => y < 1000 }, options: options({ size: 150 }) })).placements;

    assert.ok(wet.length > 5 && wet.every((placement) => placement.y >= 1000), 'none in the water');

    const road = planScatterDab(dab({ ground: { ...FLAT, isOnRoad: (x) => Math.abs(x - 1000) < 30 }, options: options({ size: 150 }) })).placements;

    assert.ok(road.every((placement) => Math.abs(placement.x - 1000) >= 30), 'none on the road');

    const allowed = planScatterDab(dab({ ground: { ...FLAT, isWet: () => true }, options: options({ size: 150, avoidWater: false }) })).placements;

    assert.ok(allowed.length > 10, 'water allowed when it is not avoided');
    assert.deepStrictEqual(planScatterDab(dab({ ground: { ...FLAT, getHeight: () => undefined } })).placements, [], 'nothing off the map');
  });

  test('picks templates by weight', () => {
    const rows = [row('A', { weight: 1 }), row('B', { weight: 3 })];

    assert.strictEqual(pickWeighted(rows, 0)?.template, 'A');
    assert.strictEqual(pickWeighted(rows, 0.24)?.template, 'A');
    assert.strictEqual(pickWeighted(rows, 0.26)?.template, 'B');
    assert.strictEqual(pickWeighted([], 0.5), undefined);

    const laid = planScatterDab(dab({ rows, options: options({ size: 200, density: 30 }) })).placements;
    const share = laid.filter((placement) => placement.template === 'B').length / laid.length;

    assert.ok(Math.abs(share - 0.75) < 0.08, `B is ${share.toFixed(2)} of ${laid.length}`);
  });

  test('turns and scales as each row says', () => {
    const fixed = planScatterDab(dab({ rows: [row('A', { rotation: 'fixed', degrees: 90, scaleMin: 0.5, scaleMax: 1.25 })], options: options({ size: 150 }) })).placements;

    assert.ok(fixed.every((placement) => Math.abs(placement.angle - Math.PI / 2) < 1e-9));
    assert.ok(fixed.every((placement) => placement.scale >= 0.5 && placement.scale <= 1.25 && Math.abs(Math.round(placement.scale * 100) - placement.scale * 100) < 1e-9));
    assert.ok(new Set(fixed.map((placement) => placement.scale)).size > 3, 'scales vary');

    const snapped = planScatterDab(dab({ rows: [row('A', { rotation: 'snap', degrees: 90 })], options: options({ size: 150 }) })).placements;

    assert.ok(snapped.every((placement) => [0, 1, 2, 3].some((step) => Math.abs(placement.angle - (step * Math.PI) / 2) < 1e-9)));
  });

  test('writes objectPrototypeScale only for a scale other than 1, and names the step', () => {
    const edits = buildScatterEdits(
      [
        { template: 'Tree', x: 10.123, y: 20, angle: 1, scale: 1 },
        { template: 'Tree', x: 30, y: 40, angle: 2, scale: 0.75 },
      ],
      [],
    ) as Extract<MapEdit, { kind: 'objectAdd' }>[];
    const scaleOf = (edit: (typeof edits)[number]) => edit.properties?.find((entry) => entry.key === 'objectPrototypeScale')?.value;

    assert.strictEqual(scaleOf(edits[0]), undefined);
    assert.deepStrictEqual(scaleOf(edits[1]), { type: 'real', value: 0.75 });
    assert.strictEqual(edits[0].x, 10.12);
    assert.notStrictEqual(
      edits[0].properties?.find((entry) => entry.key === 'uniqueID')?.value.value,
      edits[1].properties?.find((entry) => entry.key === 'uniqueID')?.value.value,
    );
    assert.strictEqual(labelScatter(143, 0), 'Scatter 143 objects');
    assert.strictEqual(labelScatter(1, 0), 'Scatter 1 object');
    assert.strictEqual(labelScatter(0, 12), 'Erase 12 objects');
    assert.strictEqual(labelScatter(2000, 3), 'Scatter 2,000 objects and erase 3 objects');
  });

  test('erases the map brush templates in the brush, all within its inner radius', () => {
    const hash = createSpatialHash();

    for (let at = 0; at < 100; at++) {
      hash.insert({ x: 900 + (at % 10) * 20, y: 900 + Math.floor(at / 10) * 20, clearance: 6, template: at % 2 ? 'Tree' : 'Rock', index: at });
    }

    const erased = planScatterErase({ centre: [1000, 1000], options: { size: 60, edgeFalloff: 0 }, seed: 1, hash, isErasable: (object) => object.template === 'Tree' });
    const objects = erased.map((slot) => hash.objects[slot]);

    assert.ok(erased.length > 0);
    assert.ok(objects.every((object) => object.template === 'Tree' && Math.hypot(object.x - 1000, object.y - 1000) <= 60));
    assert.strictEqual(
      erased.length,
      hash.objects.filter((object) => object.template === 'Tree' && Math.hypot(object.x - 1000, object.y - 1000) <= 60).length,
      'a hard brush erases all it covers',
    );
    assert.ok(objects.every((object) => object.isRemoved));
    assert.deepStrictEqual(planScatterErase({ centre: [1000, 1000], options: { size: 60, edgeFalloff: 0 }, seed: 2, hash, isErasable: () => true }).map((slot) => hash.objects[slot].template).filter((t) => t === 'Tree'), [], 'erased ones are gone');
  });

  test('erases with the falloff as the chance', () => {
    const hash = createSpatialHash();

    for (let at = 0; at < 400; at++) {
      hash.insert({ x: 800 + (at % 20) * 20, y: 800 + Math.floor(at / 20) * 20, clearance: 6, template: 'Tree', index: at });
    }

    const erased = planScatterErase({ centre: [1000, 1000], options: { size: 200, edgeFalloff: 100 }, seed: 3, hash, isErasable: () => true }).map((slot) => hash.objects[slot]);
    const near = erased.filter((object) => Math.hypot(object.x - 1000, object.y - 1000) < 50).length;
    const nearAll = hash.objects.filter((object) => Math.hypot(object.x - 1000, object.y - 1000) < 50).length;
    const far = erased.filter((object) => Math.hypot(object.x - 1000, object.y - 1000) > 170).length;
    const farAll = hash.objects.filter((object) => Math.hypot(object.x - 1000, object.y - 1000) > 170 && Math.hypot(object.x - 1000, object.y - 1000) <= 200).length;

    assert.ok(near / nearAll > 0.8 && far / farAll < 0.3, `near ${near}/${nearAll}, far ${far}/${farAll}`);
  });

  test('stops at a hard limit and says which', () => {
    const facts = { buffered: [{ template: 'tree', kind: 'tree' as const, model: 'tree_a' }] };
    const limits = { ...DEFAULT_OBJECT_LIMITS, trees: { soft: 5, hard: 10 } };
    const standing = Array.from({ length: 8 }, () => ({ template: 'Tree', flags: 0 }));
    const tally = createObjectLimitTally(standing, facts, limits);
    const result = planScatterDab(dab({ admit: (template) => tally.add(template), options: options({ size: 150 }) }));

    assert.strictEqual(result.placements.length, 2);
    assert.match(result.refusal ?? '', /Trees: the hard limit of 10/);
    assert.strictEqual(tally.total, 10);
  });

  test('counts the total, the buffers and their distinct models against the hard limits', () => {
    const facts = {
      buffered: [
        { template: 'a', kind: 'prop' as const, model: 'm1' },
        { template: 'b', kind: 'prop' as const, model: 'm2' },
      ],
    };
    const limits = { ...DEFAULT_OBJECT_LIMITS, total: { soft: 3, hard: 4 }, propModels: { soft: 1, hard: 1 } };
    const tally = createObjectLimitTally([{ template: '*Waypoints/Waypoint', flags: 0 }, { template: 'Road', flags: 2 }, { template: 'A', flags: 0 }], facts, limits);

    assert.strictEqual(tally.total, 1, 'waypoints and road points left out');
    assert.match(tally.add('B') ?? '', /Distinct prop models: the hard limit of 1/);
    assert.strictEqual(tally.add('A'), undefined);
    assert.strictEqual(tally.add('Other'), undefined);
    assert.strictEqual(tally.add('Other'), undefined);
    assert.match(tally.add('Other') ?? '', /Objects: the hard limit of 4/);
    tally.remove('A');
    tally.remove('A');
    assert.strictEqual(tally.add('B'), undefined, 'erasing the last of a model frees its slot');
  });

  test('a stroke caps what one dab lays', () => {
    assert.strictEqual(planScatterDab(dab({ maxCount: 3, options: options({ size: 200 }) })).placements.length, 3);
    assert.deepStrictEqual(planScatterDab(dab({ rows: [] })).placements, []);
  });

  test('reads the ground from the page: water, rivers and roads', () => {
    const width = 40;

    state.heights = { width, height: width, border: 0, boundaries: [], samples: new Uint16Array(width * width).fill(10) };
    state.terrain = {
      verticalScale: 1,
      textures: undefined,
      water: [{ id: 1, layerName: '', uvScrollSpeed: 0, depthColors: '', name: 'Lake', height: 50, points: [[0, 0], [100, 0], [100, 100], [0, 100]], additiveBlend: false, bumpTexture: '', skyTexture: '', fxShader: '' }],
      rivers: [],
      waves: [],
      lights: undefined,
      objectLights: undefined,
      overbright: undefined,
      environment: undefined,
    };
    state.map = {
      ...state.map,
      objects: [
        { index: 0, x: 200, y: 0, z: 0, angle: 0, flags: 2, template: 'Road', properties: [] },
        { index: 1, x: 200, y: 390, z: 0, angle: 0, flags: 4, template: 'Road', properties: [] },
      ] as ObjectView[],
    };

    const ground = createScatterGround();

    assert.strictEqual(ground.getHeight(50, 50), 10);
    assert.strictEqual(ground.getSlope(50, 50), 0);
    assert.ok(ground.isWet(50, 50));
    assert.ok(!ground.isWet(150, 50));
    assert.ok(ground.isOnRoad(210, 100));
    assert.ok(!ground.isOnRoad(300, 100));
    assert.strictEqual(ground.getHeight(-50, 50), undefined);
  });
});

suite('Map brushes', () => {
  const mapBrush: MapBrush = {
    name: 'Forest',
    rows: [row('TreeA', { weight: 70, scaleMin: 0.8, scaleMax: 1.2 }), row('ShrubB', { rotation: 'snap', degrees: 45 })],
    options: options({ heightMin: 10, clustering: 40 }),
  };

  test('writes JSON that reads back the same', () => {
    const read = parseMapBrushes(formatMapBrushes([mapBrush]));

    assert.ok('brushes' in read);
    assert.deepStrictEqual(read.brushes, [mapBrush]);
  });

  test('takes a bare map brush or a list, and clamps every value into its bounds', () => {
    const read = parseMapBrushes(
      JSON.stringify({
        name: '  Rocks ',
        rows: [{ template: 'Rock', weight: 500, rotation: 'spin', degrees: -5, scaleMin: 3, scaleMax: 0.01 }],
        options: { size: 9999, density: -1, slopeMax: 'steep', heightMin: 200, heightMax: 100, avoidWater: 'yes' },
        extra: { deep: [[[]]] },
      }),
    );

    assert.ok('brushes' in read);

    const [rocks] = read.brushes;

    assert.strictEqual(rocks.name, 'Rocks');
    assert.deepStrictEqual(rocks.rows[0], { template: 'Rock', weight: 100, rotation: 'random', degrees: 0, scaleMin: 0.1, scaleMax: 3 });
    assert.strictEqual(rocks.options.size, 200);
    assert.strictEqual(rocks.options.density, 0.1);
    assert.strictEqual(rocks.options.slopeMax, DEFAULT_SCATTER_OPTIONS.slopeMax);
    assert.strictEqual(rocks.options.heightMin, 100);
    assert.strictEqual(rocks.options.heightMax, 200);
    assert.strictEqual(rocks.options.avoidWater, true);
    assert.ok('brushes' in parseMapBrushes(JSON.stringify([mapBrush, { ...mapBrush, name: 'Other' }])));
  });

  test('refuses bad input with a message', () => {
    const refusals = [
      'not json',
      '42',
      JSON.stringify({ name: '', rows: [] }),
      JSON.stringify({ name: 'x'.repeat(81), rows: [] }),
      JSON.stringify({ name: 'Bad\nname', rows: [] }),
      JSON.stringify({ name: 'NoRows' }),
      JSON.stringify({ name: 'Rows', rows: [{ weight: 3 }] }),
      JSON.stringify({ name: 'Rows', rows: [{ template: 'A\u0000B' }] }),
      JSON.stringify({ name: 'Many', rows: Array.from({ length: MAX_BRUSH_ROWS + 1 }, () => ({ template: 'A' })) }),
      JSON.stringify({ brushes: Array.from({ length: 201 }, (_, at) => ({ name: `P${at}`, rows: [] })) }),
      ' '.repeat(MAX_BRUSH_TEXT + 1),
      `${'['.repeat(100000)}${']'.repeat(100000)}`,
    ];

    for (const text of refusals) {
      const read = parseMapBrushes(text);

      assert.ok('error' in read && read.error.length > 0, `refused: ${text.slice(0, 40)}`);
    }
    assert.ok('error' in readMapBrush(null));
  });

  test('names a copy with the first free number', () => {
    assert.strictEqual(makeUniqueBrushName('Forest', [mapBrush]), 'Forest 2');
    assert.strictEqual(makeUniqueBrushName('forest', [mapBrush, { ...mapBrush, name: 'Forest 2' }]), 'forest 3');
    assert.strictEqual(makeUniqueBrushName('Grass', [mapBrush]), 'Grass');
  });
});

suite('Scatter batch', () => {
  test('adds 5,000 objects in one batch within 300 ms', () => {
    const map = parseMap(buildMap());
    const random = createRandom(1);
    const placements: ScatterPlacement[] = Array.from({ length: 5000 }, () => ({
      template: random.next() < 0.5 ? 'TreeA' : 'TreeB',
      x: random.next() * 4000,
      y: random.next() * 4000,
      angle: random.next() * 6,
      scale: 0.8,
    }));
    const edits = buildScatterEdits(placements, []);

    applyMapEdit(map, { kind: 'batch', label: 'Scatter', edits: edits.slice(0, 100) });

    const started = performance.now();
    const after = applyMapEdit(map, { kind: 'batch', label: 'Scatter 5,000 objects', edits });
    const elapsed = performance.now() - started;

    assert.strictEqual(after.objects.length, map.objects.length + 5000);
    assert.ok(Math.abs(Number(after.objects.at(-1)?.properties.entries.find((entry) => entry.key === 'objectPrototypeScale')?.value.value) - 0.8) < 1e-6);
    assert.ok(elapsed < 300, `${elapsed.toFixed(0)} ms`);
  });
});
