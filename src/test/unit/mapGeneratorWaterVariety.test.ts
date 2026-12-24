import './provideRetailUsage';
import * as assert from 'assert';
import type { ArchetypeId } from '../../game/mapgen/archetypes/archetypeTypes';
import { readGenerationSettings, resolveSettings, type GenerationOptions, type GenerationSettings, type ResolvedSettings } from '../../game/mapgen/generationSettings';
import { WADE_DEPTH } from '../../formats/map/mapGround';
import { labelRegions, findStandingCell } from '../../formats/map/mapCheck';
import { createPlanGrid, measureChamfer } from '../../game/mapgen/plan/planGrid';
import { toStations } from '../../game/mapgen/plan/planWaterCourses';
import { planMap } from '../../game/mapgen/plan/planMap';
import type { GeneratedTerrain } from '../../game/mapgen/terrain/generateTerrain';
import { WATER_BELOW_BANK } from '../../game/mapgen/terrain/carveWater';
import { layBars } from '../../game/mapgen/terrain/layBars';
import { checkStandingWater } from '../../game/mapgen/terrain/outlineStandingWater';
import { HEIGHT_STEP } from '../../game/mapgen/terrain/shapedTerrain';
import { getTerrain, settingsFor } from './generatorFixtures';

const set = <T>(value: T) => ({ mode: 'set' as const, value });

const getFree = (archetype: ArchetypeId, seed: number, options: GenerationOptions, given: Partial<GenerationSettings> = {}): GeneratedTerrain =>
  getTerrain({ archetype, players: 2, width: 400, height: 400, layout: 'free', symmetry: 'none', seed, options, ...given });

const assertSound = (terrain: GeneratedTerrain, name: string) => {
  assert.deepStrictEqual([...terrain.validation.failures, ...terrain.plan.roles.failures], [], name);
  assert.deepStrictEqual(checkStandingWater(terrain.shaped.water.standing), [], name);
  assert.deepStrictEqual(terrain.waterCheck.looseEnds, [], name);
};

const readSea = ({ shaped }: GeneratedTerrain) => {
  const surface = shaped.water.standing.find(({ kind }) => kind === 'sea')!.height;

  return { surface, getDepth: (at: number) => (shaped.sea![at] ? surface - shaped.samples[at] * HEIGHT_STEP : 0) };
};

const countFightWater = (terrain: GeneratedTerrain): number => {
  const { width, height, border } = terrain.shaped.settings;
  const { getDepth } = readSea(terrain);
  const deep = new Uint8Array(width * height);

  for (let row = border + 1; row < height - border - 1; row++) {
    for (let column = border + 1; column < width - border - 1; column++) {
      deep[row * width + column] = getDepth(row * width + column) >= 7 ? 1 : 0;
    }
  }
  const isOpen = measureChamfer(deep, width, height, 0).map((distance) => (distance > 15 ? 1 : 0));
  let largest = 0;

  for (let first = 0; first < isOpen.length; first++) {
    if (!isOpen[first]) {
      continue;
    }
    const joined = [first];

    isOpen[first] = 0;
    for (const at of joined) {
      for (const next of [at - 1, at + 1, at - width, at + width]) {
        if (isOpen[next]) {
          isOpen[next] = 0;
          joined.push(next);
        }
      }
    }
    largest = Math.max(largest, joined.length);
  }
  return largest;
};

suite('Map generator water variety', function () {
  this.timeout(120_000);

  test('key: over many seeds each map type holds every water it may, some of its maps none, and an option set always wins', () => {
    const seeds = Array.from({ length: 300 }, (_, at) => at + 1);
    const resolve = (archetype: ArchetypeId, options: GenerationOptions = {}) => seeds.map((seed) => settingsFor({ archetype, seed, width: 420, height: 420, players: 3, options }));
    const count = <T>(values: readonly T[], isCounted: (value: T) => boolean) => values.filter(isCounted).length / values.length;
    const coasts = resolve('coastAndIsles');

    for (const river of ['none', 'narrow', 'wide', 'delta'] as const) {
      assert.ok(count(coasts, (each) => each.river === river) > 0.1, `coasts with a river ${river}`);
    }
    const [cliffs, wide] = [count(coasts, (each) => each.coast === 'cliffs'), count(coasts, (each) => each.sea === 'wide')];

    assert.ok(cliffs > 0.25 && cliffs < 0.45, `cliff coasts ${cliffs}`);
    assert.ok(wide > 0.25 && wide < 0.45, `wide seas ${wide}`);
    coasts.forEach((each) => assert.strictEqual(each.seaDrop > each.layerStep, each.coast === 'cliffs'));
    for (const archetype of ['mountainPass', 'highlandPlateaus', 'openSteppe', 'forestRealm'] as const) {
      const maps = resolve(archetype);

      assert.ok(count(maps, (each) => each.river === 'narrow') > 0.08 && count(maps, (each) => each.river === 'wide') > 0.08, archetype);
      assert.ok(count(maps, (each) => each.lake) > 0.2, `${archetype} lakes`);
      assert.ok(count(maps, (each) => each.river === 'none' && !each.lake) > 0.15, `${archetype} dry`);
      assert.ok(maps.every((each) => each.river !== 'delta' && each.sea === 'narrow' && each.coast === 'beaches'), `${archetype} has no sea`);
    }
    assert.ok(resolve('coastAndIsles', { river: set('delta'), coast: set('beaches'), sea: set('wide'), lake: set(false) }).every((each) => each.river === 'delta' && each.coast === 'beaches' && each.sea === 'wide' && !each.lake));
    assert.ok(resolve('riverValley', { river: set('wide'), lake: set(true) }).every((each) => each.river === 'none' && each.lake));
    assert.ok(resolve('lakeBasin', { lake: set(true) }).every((each) => !each.lake));
  });

  test('key: rivers and lakes come in every form, each where it makes sense, and a large map may hold two lakes', () => {
    const seeds = Array.from({ length: 400 }, (_, at) => at + 1);
    const resolve = (archetype: ArchetypeId, moisture?: number) => seeds.map((seed) => resolveSettings({ ...readGenerationSettings({ archetype, seed, width: 420, height: 420, players: 3 }), moisture }));
    const formsOf = (maps: readonly ResolvedSettings[]) => ({ rivers: new Set(maps.filter(({ river }) => river !== 'none').map(({ riverForm }) => riverForm)), lakes: new Set(maps.filter(({ lake }) => lake).flatMap(({ lakeForm, secondLakeForm }) => [lakeForm, secondLakeForm])) });
    const [pass, steppe, forest] = [resolve('mountainPass'), resolve('openSteppe'), resolve('forestRealm')];

    assert.deepStrictEqual([...formsOf(pass).rivers].sort(), ['braided', 'brook', 'gorge', 'winding']);
    assert.deepStrictEqual([...formsOf(steppe).rivers].sort(), ['braided', 'broad', 'brook', 'winding']);
    assert.ok(formsOf(pass).lakes.has('tarn') && !formsOf(steppe).lakes.has('tarn'), 'a tarn lies in the mountains');
    for (const form of ['large', 'isle', 'chain', 'marsh', 'oxbow'] as const) {
      assert.ok(formsOf(forest).lakes.has(form), `a forest's ${form}`);
    }
    steppe.filter(({ lake, lakeForm }) => lake && lakeForm === 'oxbow').forEach(({ river }) => assert.notStrictEqual(river, 'none'));
    assert.ok([...pass, ...steppe, ...forest].every(({ lakeForm, secondLakeForm }) => lakeForm !== secondLakeForm));
    const countMarshes = (maps: readonly ResolvedSettings[]) => maps.filter(({ lake, lakeForm }) => lake && lakeForm === 'marsh').length;

    assert.ok(countMarshes(resolve('forestRealm', 0.95)) > 3 * countMarshes(resolve('forestRealm', 0.1)), 'marshes come in wet biomes');
    for (const maps of [pass, steppe, forest, resolve('highlandPlateaus')]) {
      const wet = maps.filter(({ river, lake }) => river !== 'none' || lake).length / maps.length;

      assert.ok(wet > 0.6 && wet < 0.85, `${maps[0].archetype.id}: ${wet} hold a river or a lake`);
    }
  });

  test('key: isles, bars, marshes and oxbows are carved as such: land in the lake, land in the river, water to wade, a crescent', () => {
    const sampleAt = ({ plan, shaped }: GeneratedTerrain, [x, y]: readonly [number, number]) => {
      const [column, row] = plan.grid.toSample(x, y);

      return Math.round(row) * shaped.settings.width + Math.round(column);
    };
    const make = (archetype: ArchetypeId, isWanted: (settings: ResolvedSettings) => boolean) => {
      const seed = Array.from({ length: 400 }, (_, at) => at + 1).find((each) => isWanted(settingsFor({ archetype, seed: each, width: 400, height: 400, symmetry: 'none', layout: 'free' })))!;
      const terrain = getFree(archetype, seed, {});

      assertSound(terrain, `${archetype} ${seed}`);
      return terrain;
    };
    const depthAt = (terrain: GeneratedTerrain, point: readonly [number, number], level = 1) => terrain.plan.water.levels[level] - WATER_BELOW_BANK - terrain.shaped.samples[sampleAt(terrain, point)] * HEIGHT_STEP;
    const isle = make('openSteppe', (each) => each.lake && each.lakeForm === 'isle');
    const lake = isle.plan.water.pools.find((pool) => pool.isle)!;

    assert.ok(depthAt(isle, lake.centre) < -2, 'the isle stands out of its lake');
    const round = Array.from({ length: 8 }, (_, turn) => [0.4, 0.5, 0.6, 0.7].some((share) => depthAt(isle, [lake.centre[0] + Math.cos((turn * Math.PI) / 4) * lake.radius * share, lake.centre[1] + Math.sin((turn * Math.PI) / 4) * lake.radius * share]) > 2));

    assert.ok(round.filter(Boolean).length >= 6, `water on ${round.filter(Boolean).length} of 8 sides`);

    const marsh = make('forestRealm', (each) => each.lake && each.lakeForm === 'marsh' && each.river === 'none');
    const pools = marsh.plan.water.pools.filter((pool) => pool.isMarsh);

    assert.ok(pools.length >= 6, `${pools.length} pools`);
    pools.forEach(({ centre }) => assert.ok(depthAt(marsh, centre) < WADE_DEPTH, 'a pool too deep to wade'));

    const oxbow = make('openSteppe', (each) => each.lake && each.lakeForm === 'oxbow');
    const bend = oxbow.plan.water.pools.find((pool) => pool.opensTo !== undefined)!;
    const on = (turn: number, share: number): [number, number] => [bend.centre[0] + Math.cos(bend.opensTo! + turn) * bend.radius * share, bend.centre[1] + Math.sin(bend.opensTo! + turn) * bend.radius * share];

    assert.ok(depthAt(oxbow, on(Math.PI, 0.78)) > 1, 'water round its bend');
    assert.ok(depthAt(oxbow, bend.centre) < 0 && depthAt(oxbow, on(0, 0.78)) < 0, 'land inside it and where it opens');

    const braided = make('openSteppe', (each) => each.river === 'wide' && each.riverForm === 'braided' && !each.lake);
    const { stations } = braided.plan.water.courses.find(({ form }) => form === 'braided')!;
    const sunk = braided.hydrology.terraceWater.sunk?.[1] ?? 0;
    const across = stations.flatMap(({ point, normal, halfWidth }) => [-0.6, -0.4, -0.2, 0, 0.2, 0.4, 0.6].map((share) => depthAt(braided, [point[0] + normal[0] * halfWidth * share, point[1] + normal[1] * halfWidth * share])));
    const bars = across.filter((depth) => depth < sunk).length / across.length;

    assert.ok(bars > 0.05 && bars < 0.6, `${bars} of the river is bars`);
  });

  test('key: the isles of a broad and a braided river are lenses: pointed up- and downstream, whole, and clear of its crossing', () => {
    const grid = createPlanGrid(400, 100, 0);
    const [surface, bed] = [96, 86];

    for (const form of ['broad', 'braided'] as const) {
      const heights = new Float32Array(400 * 100).fill(bed);
      const stations = toStations(Array.from({ length: 98 }, (_, at): [number, number] => [40 + at * 40, 500]), () => 180);
      const ford = { course: 0, station: 50, point: stations[50].point, halfLength: 200 };

      layBars(grid, { courses: [{ kind: 'river', stations, endsInLake: false, form }], layers: [stations.map(() => 0)], lakes: [], fords: [ford], bridges: [] }, [surface + WATER_BELOW_BANK], heights, 7);
      const isLand = (at: number) => heights[at] > surface;
      const seen = new Set<number>();
      const isles: number[][] = [];

      heights.forEach((_, first) => {
        if (!isLand(first) || seen.has(first)) {
          return;
        }
        const isle = [first];

        seen.add(first);
        for (const at of isle) {
          for (const next of [at - 1, at + 1, at - 400, at + 400]) {
            if (isLand(next) && !seen.has(next)) {
              seen.add(next);
              isle.push(next);
            }
          }
        }
        isles.push(isle);
      });
      const large = isles.filter((isle) => isle.length >= 24);

      assert.ok(large.length >= 3, `${form}: ${large.length} isles`);
      for (const isle of large) {
        const columns = new Map<number, number[]>();

        isle.forEach((at) => columns.set(at % 400, [...(columns.get(at % 400) ?? []), Math.floor(at / 400)]));
        const along = [...columns.keys()].sort((a, b) => a - b);
        const widths = along.map((column) => columns.get(column)!.length);
        const widest = Math.max(...widths);

        assert.ok(widths[0] <= Math.ceil(widest * 0.5) && widths[widths.length - 1] <= Math.ceil(widest * 0.5), `${form}: an isle square at its end: ${widths.join(' ')}`);
        assert.ok(along.every((column) => Math.abs(column * 10 - ford.point[0]) > ford.halfLength), `${form}: an isle in the ford`);
        columns.forEach((rows) => assert.strictEqual(Math.max(...rows) - Math.min(...rows) + 1, rows.length, `${form}: a hollow isle`));
      }
    }
  });

  test("key: a delta's arms all come out into the sea round islands, its channels leaving no trench on the sea's floor", () => {
    const terrain = getFree('coastAndIsles', 5, { river: set('delta'), coast: set('beaches'), sea: set('narrow'), lake: set(false) });
    const { plan, shaped } = terrain;
    const { width } = shaped.settings;
    const arms = [...plan.water.tidal].filter(([, from]) => from === 0).map(([course]) => plan.water.courses[course].stations);
    const sampleAt = ([x, y]: readonly [number, number]) => {
      const [column, row] = plan.grid.toSample(x, y);

      return Math.round(row) * width + Math.round(column);
    };

    assertSound(terrain, 'delta');
    assert.ok(arms.length >= 2, `${arms.length} arms`);
    const { surface } = readSea(terrain);

    for (const stations of arms) {
      stations.forEach(({ point }) => {
        assert.ok(shaped.sea![sampleAt(point)], `an arm dry at ${point.map(Math.round).join(', ')}`);
        assert.ok(shaped.samples[sampleAt(point)] * HEIGHT_STEP < surface);
      });
    }
    const [first, second] = arms;
    const between = first.flatMap(({ point: [ax, ay] }) => second.map(({ point: [bx, by] }) => sampleAt([(ax + bx) / 2, (ay + by) / 2])));

    assert.ok(between.some((at) => !shaped.sea![at] && shaped.samples[at] * HEIGHT_STEP > surface), 'no island between the arms');
    for (const stations of arms) {
      const { point, normal, halfWidth } = stations[stations.length - 1];
      const heights = [-1.3, -1, -0.7, 0, 0.7, 1, 1.3].map((share) => shaped.samples[sampleAt([point[0] + normal[0] * halfWidth * share, point[1] + normal[1] * halfWidth * share])] * HEIGHT_STEP);
      const steps = heights.slice(1).map((value, at) => Math.abs(value - heights[at]));

      assert.ok(Math.max(...steps) < 5, `a step of ${Math.max(...steps)} on the sea's floor`);
    }
  });

  test('key: most of a cliff coast is cliff, high over the sea, and its coves let units down to the water', () => {
    const terrain = getFree('coastAndIsles', 10, { river: set('none'), coast: set('cliffs'), sea: set('narrow'), lake: set(false) });
    const { shaped } = terrain;
    const { walked: ground, sea } = shaped;
    const { width, border } = shaped.settings;

    assertSound(terrain, 'cliffs');
    const heights = shaped.cliffShores!.map(({ height }) => height).sort((a, b) => a - b);

    assert.ok(heights[heights.length >> 1] >= 60, `cliffs ${heights[heights.length >> 1]} high`);
    const labels = labelRegions(ground);
    const home = labels[findStandingCell(ground, ...shaped.graph.anchors.starts[0])];
    const toSea = measureChamfer(sea!, width, shaped.settings.height, 1);
    let shore = 0;
    let reached = 0;

    toSea.forEach((distance, at) => {
      const [column, row] = [at % width, Math.floor(at / width)];

      if (distance > 0 && distance <= 1 && plan(column, row)) {
        shore++;
        reached += labels[row * ground.columns + column] === home ? 1 : 0;
      }
    });
    function plan(column: number, row: number): boolean {
      return column > border && row > border && column < width - border && row < shaped.settings.height - border;
    }
    assert.ok(reached >= 15, `${reached} cells of shore reached`);
    assert.ok(reached < shore * 0.45, `${reached} of ${shore} cells of shore are beach`);
    assert.ok(shaped.cliffShores!.length * 5 > shore * 0.5, `${shaped.cliffShores!.length} cliff points along ${shore} cells`);
    assert.ok(shaped.water.shores.length >= 4, 'waves roll against the cliffs');
  });

  test('key: a wide sea holds 15,000 joined cells for ships, two starts by its shore and room for every farm', () => {
    for (const [seed, players, size] of [[4, 2, 400], [2, 4, 450]]) {
      const terrain = getFree('coastAndIsles', seed, { river: set('none'), sea: set('wide'), lake: set(false) }, { players, width: size, height: size });
      const { shaped } = terrain;
      const toSea = measureChamfer(shaped.sea!, size, size, 1);
      const near = shaped.graph.anchors.starts.filter((start) => {
        const [column, row] = terrain.plan.grid.toSample(...start);

        return toSea[Math.round(row) * size + Math.round(column)] * 10 < 1400;
      });

      assertSound(terrain, `wide sea ${seed}`);
      assert.ok(countFightWater(terrain) >= 15_000, `${countFightWater(terrain)} cells for ships`);
      assert.ok(near.length >= 2, `${near.length} starts by the sea`);
    }
  });

  test('key: a mountain pass takes a river and a lake when asked, and a run that finds no room leaves out only water by chance', () => {
    const options: GenerationOptions = { river: set('narrow'), lake: set(true) };
    const terrain = getFree('mountainPass', 2, options);

    assertSound(terrain, 'mountain pass');
    assert.ok(terrain.plan.water.courses.some(({ kind }) => kind === 'river'));
    assert.ok(terrain.plan.water.pools.length >= 1);
    const seed = Array.from({ length: 40 }, (_, at) => at + 1).find((each) => settingsFor({ archetype: 'openSteppe', seed: each }).river !== 'none')!;
    const plans = [{}, options].map((each) => planMap(settingsFor({ archetype: 'openSteppe', seed, symmetry: 'none', layout: 'free', options: each }), undefined, { candidate: 3 }));

    assert.strictEqual(plans[0].water.courses.length, 0);
    assert.strictEqual(plans[1].settings.river, 'narrow');
  });
});
