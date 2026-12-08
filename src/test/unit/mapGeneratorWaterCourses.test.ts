import * as assert from 'assert';
import type { PlannedObject } from '../../formats/map/mapBuilder';
import type { GenerationSettings } from '../../game/mapgen/generationSettings';
import type { MapPlan } from '../../game/mapgen/plan/planMap';
import { createPlanGrid } from '../../game/mapgen/plan/planGrid';
import { toStations } from '../../game/mapgen/plan/planWaterCourses';
import type { CarvedRibbon, CarvedStandingWater } from '../../game/mapgen/terrain/carveWater';
import { checkWater } from '../../game/mapgen/terrain/checkWater';
import { chooseFallSheets, FALL_MODELS } from '../../game/mapgen/terrain/dressFalls';
import { leadToWater } from '../../game/mapgen/terrain/flowStreams';
import { createRandom } from '../../game/mapgen/noise';
import { getTerrain } from './generatorFixtures';

const grid = createPlanGrid(100, 100, 10);
const levels = [50, 100, 150];

const makeCourse = (stations: number, upper: number) => ({
  courses: [{ kind: 'stream' as const, endsInLake: false, stations: toStations(Array.from({ length: stations }, (_, at): [number, number] => [100 + at * 40, 400]), () => 20) }],
  layers: [Array.from({ length: stations }, (_, at) => (at < upper ? 2 : 1))],
});

const makeRibbon = (from: number, to: number, height: number): CarvedRibbon => ({
  name: 'stream1',
  kind: 'stream',
  isFord: false,
  height,
  lines: [from, (from + to) / 2, to].map((x) => ({ a: [x, 420] as [number, number], b: [x, 380] as [number, number] })),
});

const makeStepHeights = () =>
  Float32Array.from({ length: grid.width * grid.height }, (_, at) => {
    const [x] = grid.toWorld(at % grid.width, Math.floor(at / grid.width));

    return x < 280 ? 146 : 96;
  });

suite('Map generator water courses: every course ends in water, every fall reaches its rim', () => {
  test('the check counts a stream that stops short of any water, and not one that runs into a lake', () => {
    const water = makeCourse(8, 0);
    const heights = new Float32Array(grid.width * grid.height).fill(100);
    const lake: CarvedStandingWater = { kind: 'lake', height: 96, points: [[380, 300], [600, 300], [600, 500], [380, 500]] };
    const input = { grid, heights, water, levels, ribbons: [], objects: [] };

    assert.strictEqual(checkWater({ ...input, standing: [] }).looseEnds.length, 1);
    assert.deepStrictEqual(checkWater({ ...input, standing: [lake] }).looseEnds, []);
    assert.strictEqual(checkWater({ ...input, standing: [{ ...lake, height: 146 }] }).looseEnds.length, 1);
  });

  test('key: the check counts a fall whose upper water stops at its last station, short of the rim, and not one whose water reaches the step', () => {
    const water = makeCourse(8, 5);
    const heights = makeStepHeights();
    const model: PlannedObject = { template: FALL_MODELS[0].template, x: 288, y: 400, angle: 0, owner: '' };
    const input = { grid, heights, water, levels, standing: [], objects: [model] };
    const short = checkWater({ ...input, ribbons: [makeRibbon(100, 260, 146), makeRibbon(300, 380, 96)] });
    const reaching = checkWater({ ...input, ribbons: [makeRibbon(100, 280, 146), makeRibbon(280, 380, 96)] });

    assert.strictEqual(short.falls, 1);
    assert.strictEqual(short.shortFalls.length, 1, JSON.stringify(short));
    assert.deepStrictEqual(reaching.shortFalls, [], JSON.stringify(reaching));
  });

  test('a stream line stopping short of its water is led on to it, and one running deep into it is cut a little past its shore', () => {
    const wet = new Uint8Array(grid.width * grid.height);

    wet.forEach((_, at) => (wet[at] = grid.toWorld(at % grid.width, Math.floor(at / grid.width))[0] >= 500 ? 1 : 0));
    const plan = { grid, terraces: { wild: new Uint8Array(wet.length) } } as unknown as MapPlan;
    const layers = new Uint8Array(wet.length);
    const short = leadToWater(Array.from({ length: 9 }, (_, at): [number, number] => [100 + at * 40, 400]), { plan, layers }, wet);
    const deep = leadToWater(Array.from({ length: 15 }, (_, at): [number, number] => [100 + at * 40, 400]), { plan, layers }, wet);
    const end = (line: [number, number][]) => line[line.length - 1][0];

    assert.ok(end(short) >= 500 && end(short) <= 560, `the led line ends at ${end(short)}`);
    assert.ok(end(deep) >= 500 && end(deep) <= 560, `the cut line ends at ${end(deep)}`);
  });

  test('key: a fall takes the shipped model its water\'s width calls for, stacked rather than stretched for a tall drop', () => {
    const random = createRandom(1);
    const templates = (width: number, drop: number, isRagged = false) => chooseFallSheets(width, drop, isRagged, random).map((sheet) => sheet.model.template);

    assert.deepStrictEqual(templates(35, 50), ['WaterfallC04']);
    assert.deepStrictEqual(templates(70, 50), ['WaterfallC02']);
    assert.deepStrictEqual(templates(170, 50), ['WideWaterfall01']);
    const tall = chooseFallSheets(35, 100, false, random);

    assert.deepStrictEqual(tall.map((sheet) => sheet.tier), [0, 1]);
    assert.ok(tall.every((sheet) => sheet.scale <= 1.3));
    const ragged = chooseFallSheets(150, 50, true, random);
    const span = ragged.reduce((sum, sheet) => sum + sheet.model.span * sheet.scale, 0);

    assert.ok(ragged.length >= 3, `${ragged.length} sheets`);
    assert.ok(ragged.every((sheet) => sheet.model.template !== 'WideWaterfall01'));
    assert.ok(span >= 150, `the sheets span ${span}`);
  });

  test('key: across map types and seeds every generated course ends in water, none is laid twice, and every fall\'s water reaches its rim', function () {
    this.timeout(300_000);
    let falls = 0;

    const cases: Partial<GenerationSettings>[] = [
      { archetype: 'riverValley', seed: 6 },
      { archetype: 'riverValley', seed: 2 },
      { archetype: 'lakeBasin', players: 4, width: 450, height: 450 },
      { archetype: 'lakeBasin', players: 4, width: 450, height: 450, seed: 4 },
    ];

    for (const given of cases) {
      const { waterCheck } = getTerrain(given);

      assert.deepStrictEqual(waterCheck.looseEnds, [], `${JSON.stringify(given)}: loose ends`);
      assert.strictEqual(waterCheck.doubled, 0, `${JSON.stringify(given)}: doubled courses`);
      assert.deepStrictEqual(waterCheck.shortFalls, [], `${JSON.stringify(given)}: short falls`);
      falls += waterCheck.falls;
    }
    assert.ok(falls >= 4, `${falls} falls`);
  });
});
