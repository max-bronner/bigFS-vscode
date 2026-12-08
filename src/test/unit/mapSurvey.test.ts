import * as assert from 'assert';
import { compareToRetail, formatRetailComparison } from '../../game/mapsurvey/compareToRetail';
import { measurePatches } from '../../game/mapsurvey/measurePatches';
import { measureWood } from '../../game/mapsurvey/measureWood';
import { surveyMap, type SurveyMapInput } from '../../game/mapsurvey/surveyMap';

const SCALE = 10 / 256;

const buildTwoTerraces = (options: { markMesa?: boolean } = {}): SurveyMapInput => {
  const width = 120;
  const height = 80;
  const heights = new Float32Array(width * height);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const isRamp = y >= 30 && y < 50;
      let value = x < 50 ? 50 : x >= 70 ? 100 : isRamp ? 50 + ((x - 50) / 20) * 50 : x < 60 ? 50 : 100;

      if ((x - 20) ** 2 + (y - 60) ** 2 <= 36) {
        value += 30;
      }
      heights[y * width + x] = value;
    }
  }
  const samples = Uint16Array.from(heights, (value) => Math.round(value / SCALE));
  const planes = options.markMesa
    ? Uint8Array.from(heights, (_, at) => ((at % width) - 20) ** 2 + (Math.floor(at / width) - 60) ** 2 <= 49 ? 1 : 0)
    : undefined;

  return {
    width,
    height,
    border: 0,
    boundaries: [[width - 1, height - 1]],
    samples,
    verticalScale: SCALE,
    planes,
    water: [],
    starts: [
      [200, 400],
      [1000, 400],
    ],
    objects: [],
    riverCount: 0,
    waveCount: 0,
  };
};

const buildMap = (
  width: number,
  height: number,
  heightAt: (x: number, y: number) => number,
  starts: [number, number][],
  isBlocked?: (x: number, y: number) => boolean,
): SurveyMapInput => {
  const samples = new Uint16Array(width * height);
  const planes = isBlocked ? new Uint8Array(width * height) : undefined;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      samples[y * width + x] = Math.round(heightAt(x, y) / SCALE);
      if (planes && isBlocked!(x, y)) {
        planes[y * width + x] = 1;
      }
    }
  }
  return { width, height, border: 0, boundaries: [[width - 1, height - 1]], samples, verticalScale: SCALE, planes, water: [], starts, objects: [], riverCount: 0, waveCount: 0 };
};

const buildRimStyles = (): SurveyMapInput =>
  buildMap(
    120,
    160,
    (x, y) => {
      const isIncline = y >= 80 || (y >= 30 && y < 50);

      return x < 50 ? 50 : x >= 70 ? 100 : isIncline ? 50 + ((x - 50) / 20) * 50 : x < 60 ? 50 : 100;
    },
    [
      [200, 800],
      [1000, 800],
    ],
  );

const buildBasin = (gaps: readonly number[]): SurveyMapInput => {
  const isWall = (x: number, y: number) => {
    const radius = Math.hypot(x - 100, y - 100);
    const angle = Math.atan2(y - 100, x - 100);

    return radius >= 50 && radius <= 53 && !gaps.some((gap) => Math.abs(Math.atan2(Math.sin(angle - gap), Math.cos(angle - gap))) * radius < 6);
  };

  return buildMap(200, 200, (x, y) => (isWall(x, y) ? 60 : 0), [[1000, 1000]], isWall);
};

suite('Map survey', () => {
  test('rims are told apart by their slope profile: a cliff with a ramp through it and a long slope band', () => {
    const survey = surveyMap(buildRimStyles());

    assert.strictEqual(survey.layers.length, 2);
    assert.ok(survey.rims.lengths.cliff >= 500 && survey.rims.lengths.cliff <= 900, `cliff ${survey.rims.lengths.cliff}`);
    assert.ok(survey.rims.lengths.slopeBand >= 700 && survey.rims.lengths.slopeBand <= 900, `slope band ${survey.rims.lengths.slopeBand}`);
    assert.strictEqual(survey.rims.lengths.bank + survey.rims.lengths.stepped, 0);
    assert.strictEqual(survey.rims.styles, 2);
    assert.strictEqual(survey.ramps.length, 2);
  });

  test('a basin counts one entrance per gap in its wall, and open ground one opening all round', () => {
    const one = surveyMap(buildBasin([0]));
    const two = surveyMap(buildBasin([0, Math.PI]));
    const open = surveyMap(buildMap(200, 200, () => 0, [[1000, 1000]]));

    assert.strictEqual(one.paths.perStart[0].entrances, 1);
    assert.strictEqual(two.paths.perStart[0].entrances, 2);
    assert.strictEqual(open.paths.perStart[0].entrances, 1);
    assert.ok(open.paths.perStart[0].openingWidth > 4 * one.paths.perStart[0].openingWidth, `${open.paths.perStart[0].openingWidth} against ${one.paths.perStart[0].openingWidth}`);
  });

  test('paths are walked round walls, not measured straight, and their fairness is least over most', () => {
    const input = buildMap(
      200,
      200,
      (x) => (x >= 98 && x <= 101 ? 80 : 0),
      [
        [500, 1500],
        [1500, 1500],
      ],
      (x, y) => x >= 98 && x <= 101 && y > 20,
    );
    const survey = surveyMap({ ...input, objects: [{ template: 'TreeOak01', x: 500, y: 1200 }, { template: 'TreeOak01', x: 1500, y: 600 }] });
    const [first, second] = survey.paths.perStart;

    assert.ok(first.nearestOpponent! > 2500, `walk ${first.nearestOpponent}`);
    assert.strictEqual(first.nearestOpponent, second.nearestOpponent);
    assert.strictEqual(survey.paths.opponentFairness, 1);
    assert.ok(Math.abs(first.nearestWood! - 300) <= 20 && Math.abs(second.nearestWood! - 900) <= 40, `${first.nearestWood} ${second.nearestWood}`);
    assert.deepStrictEqual([first.woodByWalk, second.woodByWalk], [[1, 1], [0, 1]]);
    assert.strictEqual(first.baseSpace, 1);
  });

  test('foam and ripples are counted per kilometre of river, and not at all without rivers', () => {
    const flat = buildMap(40, 40, () => 50, [[100, 100]]);
    const foam = (template: string, x: number) => ({ template, x, y: 100 });
    const withRiver: SurveyMapInput = { ...flat, riverCount: 1, riverLength: 2500, objects: [foam('WaterRippleSpawn', 50), foam('WaterRipples', 60), foam('WaterRippleSpawn', 70), foam('RockGrey05', 80)] };

    assert.strictEqual(surveyMap(withRiver).water.foamPerKm, 1.2);
    assert.strictEqual(surveyMap({ ...withRiver, riverCount: 0, riverLength: 0 }).water.foamPerKm, undefined);
  });

  test('a two-terrace map with one ramp gives two layers at their heights and one ramp of its gradient and length', () => {
    const survey = surveyMap(buildTwoTerraces());

    assert.strictEqual(survey.layers.length, 2);
    assert.ok(Math.abs(survey.layers[0].height - 50) <= 4 && Math.abs(survey.layers[1].height - 100) <= 4, survey.layers.map((layer) => layer.height).join('/'));
    assert.strictEqual(survey.ramps.length, 1);
    assert.ok(Math.abs(survey.ramps[0].gradient - 0.25) < 0.02, `gradient ${survey.ramps[0].gradient}`);
    assert.ok(survey.ramps[0].length >= 180 && survey.ramps[0].length <= 220, `length ${survey.ramps[0].length}`);
    assert.deepStrictEqual(survey.rampsPerStep, [1]);
    assert.strictEqual(survey.bottlenecks.length, 1);
    assert.ok(survey.bottlenecks[0] >= 130 && survey.bottlenecks[0] <= 190, `bottleneck ${survey.bottlenecks[0]}`);
  });

  test('a plateau nothing climbs counts as unreachable passable ground until it is marked impassable', () => {
    const open = surveyMap(buildTwoTerraces());
    const marked = surveyMap(buildTwoTerraces({ markMesa: true }));

    assert.ok(open.passability.unreachableCells > 0);
    assert.strictEqual(marked.passability.unreachableCells, 0);
  });

  test('wood counts the trees within each radius of each start, its evenness and its groves', () => {
    const grove = Array.from({ length: 12 }, (_, at): [number, number] => [500 + (at % 4) * 40, 500 + Math.floor(at / 4) * 40]);
    const wood = measureWood([...grove, [1600, 1600]], [
      [500, 500],
      [2000, 2000],
    ]);

    assert.deepStrictEqual(wood.perStart[0], [12, 12, 12]);
    assert.deepStrictEqual(wood.perStart[1], [0, 1, 1]);
    assert.strictEqual(wood.fairness, 12);
    assert.strictEqual(wood.largestGrove, 12);
    assert.strictEqual(wood.largeGroves, 1);
    assert.strictEqual(wood.nearestMedian, 40);
  });

  test('texture patches are runs of one class joined four ways: speckle, the median patch and the patch the median cell lies in', () => {
    const columns = 20;
    const rows = 10;
    const cellClass = new Int16Array(columns * rows);

    for (let y = 2; y < 7; y++) {
      for (let x = 2; x < 8; x++) {
        cellClass[y * columns + x] = 1;
      }
    }
    cellClass[1 * columns + 12] = 2;
    cellClass[2 * columns + 13] = 2;
    for (let y = 0; y < rows; y++) {
      cellClass[y * columns + 19] = 3;
    }
    const patches = measurePatches({ columns, rows, inPlay: new Uint8Array(columns * rows).fill(1) }, cellClass, (kind) => kind === 3);
    const counted = columns * rows - rows;

    assert.strictEqual(patches.per1000, Math.round((4 / counted) * 1e6) / 1000);
    assert.strictEqual(patches.speckle, Math.round((2 / counted) * 1000) / 1000);
    assert.strictEqual(patches.medianCells, 158);
    assert.strictEqual(patches.cellMedianCells, 158);
    assert.deepStrictEqual(patches.bins, [2, 0, 30, 158, 0, 0].map((cells) => Math.round((cells / counted) * 1000) / 1000));
  });

  test('the comparison counts the maps within the retail range and the target', () => {
    const survey = surveyMap(buildTwoTerraces());
    const rows = compareToRetail([survey, survey]);
    const layers = rows.find((row) => row.range.id === 'layers')!;

    assert.strictEqual(layers.count, 2);
    assert.strictEqual(layers.withinRetail, 2);
    assert.match(formatRetailComparison(rows), /\| walkable layers \| 2 \(1-4\) \| 1-5 \| 2 \(2-2\) \| 2\/2 \| 2\/2 \|/);
  });
});
