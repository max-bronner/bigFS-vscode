import * as assert from 'assert';
import type { PlannedObject } from '../../formats/map/mapBuilder';
import type { GenerationSettings } from '../../game/mapgen/generationSettings';
import type { MapPlan } from '../../game/mapgen/plan/planMap';
import { createPlanGrid } from '../../game/mapgen/plan/planGrid';
import { toStations } from '../../game/mapgen/plan/planWaterCourses';
import type { CarvedRibbon, CarvedStandingWater } from '../../game/mapgen/terrain/carveWater';
import { checkWater } from '../../game/mapgen/terrain/checkWater';
import { FALL_MODELS, chooseFallTiers, dressFalls, readGameHeight } from '../../game/mapgen/terrain/dressFalls';
import { shapeFalls } from '../../game/mapgen/terrain/shapeFalls';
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
    const input = { grid, heights, water, levels, ribbons: [], objects: [], falls: [] };

    assert.strictEqual(checkWater({ ...input, standing: [] }).looseEnds.length, 1);
    assert.deepStrictEqual(checkWater({ ...input, standing: [lake] }).looseEnds, []);
    assert.strictEqual(checkWater({ ...input, standing: [{ ...lake, height: 146 }] }).looseEnds.length, 1);
  });

  test('key: the check counts a fall whose upper water stops at its last station, short of the rim, and not one whose water reaches the step', () => {
    const water = makeCourse(8, 5);
    const heights = makeStepHeights();
    const model: PlannedObject = { template: FALL_MODELS[0].template, x: 288, y: 400, angle: 0, owner: '' };
    const { stations } = water.courses[0];
    const tier = { drop: 50, scale: 1, sheets: [], lip: [280, 400] as [number, number], upper: 146, lower: 96 };
    const falls = [{ kind: 'stream' as const, upper: stations[4], lower: stations[5], surfaces: { upper: 146, lower: 96 }, flow: [1, 0] as [number, number], tiers: [tier] }];
    const input = { grid, heights, water, levels, standing: [], objects: [model], falls };
    const short = checkWater({ ...input, ribbons: [makeRibbon(100, 260, 146), makeRibbon(300, 380, 96)] });
    const reaching = checkWater({ ...input, ribbons: [makeRibbon(100, 280, 146), makeRibbon(280, 380, 96)] });

    assert.strictEqual(short.falls, 1);
    assert.strictEqual(short.shortFalls.length, 1, JSON.stringify(short));
    assert.deepStrictEqual(reaching.shortFalls, [], JSON.stringify(reaching));
    const still = (to: number): CarvedStandingWater => ({ kind: 'stream', height: 145, points: [[100, 370], [to, 370], [to, 430], [100, 430]] });
    const ribbons = [makeRibbon(100, 280, 146), makeRibbon(280, 380, 96)];

    assert.strictEqual(checkWater({ ...input, ribbons, standing: [still(250)] }).shortFalls.length, 1);
    assert.deepStrictEqual(checkWater({ ...input, ribbons, standing: [still(281)] }).shortFalls, []);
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

  test('key: a fall takes the shipped model its water\'s width calls for, one long sheet down a tall cliff or a cascade of short ones', () => {
    const random = createRandom(1);
    const templates = (width: number, drop: number, isRagged = false) => chooseFallTiers(width, drop, isRagged, random).flatMap(({ sheets }) => sheets.map((sheet) => sheet.model.template));

    assert.deepStrictEqual(templates(35, 60), ['WaterfallC04']);
    assert.deepStrictEqual(templates(70, 60), ['WaterfallC02']);
    assert.deepStrictEqual(templates(185, 60), ['WideWaterfall01']);
    const steps = chooseFallTiers(35, 160, false, random);
    const rolls = Array.from({ length: 30 }, () => chooseFallTiers(100, 150, false, random).length);

    assert.ok(steps.length >= 2 && steps.every(({ scale }) => scale <= 1.5), JSON.stringify(steps.map(({ scale }) => scale)));
    assert.ok(Math.abs(steps.reduce((sum, { drop }) => sum + drop, 0) - 160) < 0.01);
    assert.ok(rolls.every((count) => count === 1), rolls.join());
    const [{ sheets: ragged }] = chooseFallTiers(150, 50, true, random);
    const span = ragged.reduce((sum, sheet) => sum + sheet.model.span * sheet.scale, 0);

    assert.ok(ragged.length >= 3, `${ragged.length} sheets`);
    assert.ok(ragged.every((sheet) => sheet.model.template !== 'WideWaterfall01'));
    assert.ok(span >= 150, `the sheets span ${span}`);
  });

  test('key: the river runs on to a cliff that lies past its planned fall, a cascade\'s lower cliffs stand out in front, and no stone hangs in the air', () => {
    const heights = Float32Array.from({ length: grid.width * grid.height }, (_, at) => (grid.toWorld(at % grid.width, 0)[0] <= 340 ? 260 : 20));
    const stations = makeCourse(8, 5).courses[0].stations;
    const surfaces = { upper: 256, lower: 46 };
    const ribbons = [makeRibbon(100, 280, 256), makeRibbon(280, 700, 46)];
    const [fall] = shapeFalls({ grid, heights, falls: [{ kind: 'stream', upper: stations[4], lower: stations[5], surfaces }], ribbons, standing: [], seed: 3 });
    const ground = (x: number) => readGameHeight(grid, heights, [x, 400]);

    assert.ok(fall.tiers.length >= 2, `${fall.tiers.length} tiers`);
    assert.ok(Math.abs(fall.tiers[0].lip[0] - 336) <= 10, `the lip at ${fall.tiers[0].lip[0]}`);
    const upperEnd = Math.max(...ribbons[0].lines.map(({ a }) => a[0]));

    assert.ok(upperEnd >= fall.tiers[0].lip[0] && upperEnd <= fall.tiers[0].lip[0] + 12, `the river ends at ${upperEnd}`);
    for (let x = 260; x <= fall.tiers[0].lip[0] - 5; x += 5) {
      assert.ok(ground(x) < 256, `dry at ${x}`);
    }
    fall.tiers.slice(1).forEach(({ lip, upper }, at) => {
      assert.ok(lip[0] - fall.tiers[at].lip[0] >= 55, 'the ledge stands out');
      assert.ok(ground(lip[0] - 20) < upper && ground(lip[0] - 20) > upper - 10, `the ledge at ${ground(lip[0] - 20)} under ${upper}`);
      assert.ok(ribbons.some((ribbon) => ribbon.height === upper), 'water on the ledge');
    });
    const stones = dressFalls({ grid, heights, falls: [fall], seed: 3 }).filter(({ template }) => /Rock/.test(template));

    assert.ok(stones.length > 0);
    for (const { x, y, z = 0 } of stones) {
      const base = readGameHeight(grid, heights, [x, y]) + z;
      const lowest = Math.min(...Array.from({ length: 12 }, (_, turn) => readGameHeight(grid, heights, [x + Math.cos((turn * Math.PI) / 6) * 8, y + Math.sin((turn * Math.PI) / 6) * 8])));

      assert.ok(base <= lowest + 1.5, `a stone at ${x}, ${y} stands ${base - lowest} over its lowest side`);
    }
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
      const { waterCheck, hydrology } = getTerrain(given);
      const isInside = ([x, y]: [number, number], points: [number, number][]) =>
        points.reduce((inside, [ax, ay], at) => {
          const [bx, by] = points[(at + 1) % points.length];

          return ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax) ? !inside : inside;
        }, false);

      for (const { flow, tiers: [top] } of hydrology.falls) {
        const at: [number, number] = [top.lip[0] - flow[0] * 8, top.lip[1] - flow[1] * 8];

        assert.ok(
          hydrology.water.standing.some(({ height, points }) => Math.abs(height + 1 - top.upper) < 1.5 && isInside(at, points)),
          `${JSON.stringify(given)}: the water stops short of the fall at ${top.lip}`,
        );
      }

      assert.deepStrictEqual(waterCheck.looseEnds, [], `${JSON.stringify(given)}: loose ends`);
      assert.strictEqual(waterCheck.doubled, 0, `${JSON.stringify(given)}: doubled courses`);
      assert.deepStrictEqual(waterCheck.shortFalls, [], `${JSON.stringify(given)}: short falls`);
      falls += waterCheck.falls;
    }
    assert.ok(falls >= 4, `${falls} falls`);
  });
});
