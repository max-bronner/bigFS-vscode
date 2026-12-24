import './provideRetailUsage';
import * as assert from 'assert';
import { CELL_SIZE, DEEP, WADE_DEPTH } from '../../formats/map/mapGround';
import type { CarvedStandingWater } from '../../game/mapgen/terrain/carveWater';
import { FISH_HEIGHT } from '../../game/mapgen/world/planDetails';
import { createPlanGrid } from '../../game/mapgen/plan/planGrid';
import { checkStandingWater, outlineStandingWater } from '../../game/mapgen/terrain/outlineStandingWater';
import { buildGeneratedMap } from '../../game/mapgen/world/buildGeneratedMap';
import { getShippedObjectSets } from '../../game/mapgen/world/objectSets';
import { getWorldBudget } from '../../game/mapgen/world/populateWorld';
import { DEFAULT_OBJECT_LIMITS } from '../../formats/map/mapCheck';
import { getTerrain } from './generatorFixtures';
import { generatePanelTerrain, readPanelSettings } from '../../game/mapgen/panelGenerator';
import { DEFAULT_TERRAIN_RULES } from '../../game/mapgen/terrain/generateTerrain';
import { shapeRegionLakes } from '../../game/mapgen/terrain/carveHydrology';
import { WATER_BELOW_BANK } from '../../game/mapgen/terrain/carveWater';
import { HEIGHT_STEP } from '../../game/mapgen/terrain/shapedTerrain';
import { getStageSeed } from '../../game/mapgen/plan/stageSeeds';
import { shapeLake } from '../../game/mapgen/terrain/shapeLakes';
import { measureShoreField, outlineShores } from '../../game/mapgen/waterBodies';
import type { WorldPoint } from '../../game/mapgen/layoutAnchors';
import { pickBiomeWaterLook } from '../../game/mapgen/biomes/biomeProfiles';

const body = (height: number, points: [number, number][]): CarvedStandingWater => ({ kind: 'river', height, points });

const getArea = (points: readonly WorldPoint[]) => Math.abs(points.reduce((sum, [x, y], at) => sum + x * points[(at + 1) % points.length][1] - points[(at + 1) % points.length][0] * y, 0) / 2);

const getHull = (points: readonly WorldPoint[]): WorldPoint[] => {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn = (o: WorldPoint, a: WorldPoint, b: WorldPoint) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const chain = (list: WorldPoint[]) => list.reduce<WorldPoint[]>((kept, point) => {
    while (kept.length >= 2 && turn(kept[kept.length - 2], kept[kept.length - 1], point) <= 0) {
      kept.pop();
    }
    return [...kept, point];
  }, []);

  return [...chain(sorted).slice(0, -1), ...chain([...sorted].reverse()).slice(0, -1)];
};

const measureRoundness = (points: readonly WorldPoint[]) => {
  const perimeter = points.reduce((sum, [x, y], at) => sum + Math.hypot(points[(at + 1) % points.length][0] - x, points[(at + 1) % points.length][1] - y), 0);
  const area = getArea(points);

  return { quotient: (4 * Math.PI * area) / perimeter ** 2, solidity: area / getArea(getHull(points)) };
};

const isInside = ([x, y]: WorldPoint, points: readonly WorldPoint[]) => {
  let inside = false;

  for (let at = 0, back = points.length - 1; at < points.length; back = at++) {
    const [ax, ay] = points[back];
    const [bx, by] = points[at];

    if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) {
      inside = !inside;
    }
  }
  return inside;
};

const getMedian = (values: readonly number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

const box = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];

suite('Map generator standing water', function () {
  this.timeout(60_000);

  test('the check finds a polygon crossing itself and two that overlap or nest, and passes apart ones', () => {
    assert.deepStrictEqual(checkStandingWater([body(10, box(0, 0, 100, 100)), body(10, box(200, 0, 300, 100))]), []);
    assert.deepStrictEqual(checkStandingWater([body(10, [[0, 0], [100, 100], [100, 0], [0, 100]])]), ['Standing water 1 crosses itself']);
    assert.deepStrictEqual(checkStandingWater([body(10, box(0, 0, 100, 100)), body(10, box(50, 50, 150, 150))]), ['Standing water 1 overlaps standing water 2']);
    assert.deepStrictEqual(checkStandingWater([body(10, box(0, 0, 100, 100)), body(12, box(20, 20, 40, 40))]), ['Standing water 1 overlaps standing water 2']);
  });

  test("a river's runs meeting with crossing ends become one body that follows the waterline, not spilling over the dry banks (key test)", () => {
    const grid = createPlanGrid(60, 40, 0);
    const heights = Float32Array.from({ length: 60 * 40 }, (_, at) => (Math.floor(at / 60) >= 15 && Math.floor(at / 60) < 25 ? 5 : 20));
    const middle = 30 * CELL_SIZE;
    const runs = [body(8, [[0, 100], [middle + 20, 100], [middle - 20, 300], [0, 300]]), body(8, [[middle - 20, 100], [590, 100], [590, 300], [middle + 20, 300]])];

    assert.ok(checkStandingWater(runs).length > 0, 'the runs overlap as they were');
    const outlined = outlineStandingWater(runs, heights, grid);

    assert.strictEqual(outlined.length, 1);
    assert.deepStrictEqual(checkStandingWater(outlined), []);
    assert.ok(outlined[0].points.every(([, y]) => y > 13 * CELL_SIZE && y < 26 * CELL_SIZE), JSON.stringify(outlined[0].points.map(([, y]) => y)));
  });

  test("a loop holding a stream's water takes a stream's look, under a PCA effect the shipped streams lie under, whatever its level's largest body (key test)", () => {
    const grid = createPlanGrid(60, 40, 0);
    const heights = Float32Array.from({ length: 60 * 40 }, (_, at) => {
      const row = Math.floor(at / 60);
      const column = at % 60;

      return (row >= 2 && row < 12) || (column >= 39 && column < 42 && row < 26) || (row >= 30 && row < 34 && column >= 5 && column < 35) ? 5 : 20;
    });
    const river = body(8, box(0, 10, 590, 120));
    const joining: CarvedStandingWater = { kind: 'stream', height: 8, points: box(380, 100, 420, 260) };
    const apart: CarvedStandingWater = { kind: 'stream', height: 8, points: box(40, 290, 350, 340) };
    const alone = body(8, box(0, 10, 590, 120));
    const outlined = outlineStandingWater([river, joining, apart], heights, grid);

    assert.strictEqual(outlined.length, 2);
    assert.deepStrictEqual(outlined.map((each) => each.kind), ['stream', 'stream']);
    assert.deepStrictEqual(outlineStandingWater([alone], heights, grid).map((each) => each.kind), ['river']);

    const streamShaders = ['Wtr_Gondor.W3D', 'Wtr_Celduin.W3D', 'WaterPlanePCA.W3D', 'Wtr_Forlindon.W3D', 'Wtr_Ettenmoors.W3D'];

    for (const biome of ['temperate', 'woodland', 'dry', 'alpine', 'snow', 'wasteland']) {
      for (let seed = 0; seed < 12; seed++) {
        assert.ok(streamShaders.includes(pickBiomeWaterLook(seed, biome, 'stream').fxShader), `${biome} ${seed}`);
      }
    }
  });

  test("a river at the sea's height that runs into it is the sea's own water, with no strip between them (key test)", () => {
    const grid = createPlanGrid(60, 40, 0);
    const sea = Uint8Array.from({ length: 60 * 40 }, (_, at) => (at % 60 < 20 ? 1 : 0));
    const heights = Float32Array.from(sea, (value, at) => (value || (Math.floor(at / 60) >= 15 && Math.floor(at / 60) < 25) ? 2 : 30));
    const river = body(8, box(190, 150, 590, 240));
    const outlined = outlineStandingWater([river, { kind: 'sea', height: 8, points: box(0, 0, 190, 390) }], heights, grid, sea);

    assert.deepStrictEqual(outlined.map((each) => each.kind), ['sea']);
    assert.ok(isInside([500, 200], outlined[0].points), 'the sea stops short of the river');
  });

  test("a channel's round end past its flat polygon is water too, not a dry hole (key test)", () => {
    const grid = createPlanGrid(60, 40, 0);
    const heights = Float32Array.from({ length: 60 * 40 }, (_, at) => (Math.floor(at / 60) >= 15 && Math.floor(at / 60) < 25 && at % 60 < 35 ? 2 : 30));
    const [outlined] = outlineStandingWater([body(8, box(0, 140, 300, 250))], heights, grid);

    assert.ok(isInside([330, 200], outlined.points), 'the end of the channel is left dry');
  });

  test('a river running into a lake basin\'s lake raises no rim across it (key test)', () => {
    const { plan, shaped } = getTerrain({ archetype: 'lakeBasin', players: 4, width: 450, height: 450, seed: 1 });
    const { wet, levels } = shapeRegionLakes(plan, getStageSeed(plan.settings.seed, 'water'));
    let raised = 0;

    wet.forEach((value, at) => {
      if (value && shaped.samples[at] * HEIGHT_STEP >= plan.water.levels[levels[at]] - WATER_BELOW_BANK) {
        raised++;
      }
    });
    assert.ok(wet.some(Boolean), 'no lake');
    assert.strictEqual(raised, 0, `${raised} samples of the lake stand out of it`);
  });

  test('a river at the sea\'s level is deep enough to hide its bed, with fords units still wade (key test)', () => {
    const settings = readPanelSettings({ archetype: 'coastAndIsles', players: 2, width: 300, height: 300, seed: 1, options: {}, biomes: [] });

    assert.ok(!('refusal' in settings));
    const { plan, shaped } = generatePanelTerrain(settings, DEFAULT_TERRAIN_RULES);
    const { fords, courses, layers } = shaped.terraces.water;
    const sea = shaped.water.standing.find((body) => body.kind === 'sea')!;
    const getDepth = ([x, y]: readonly [number, number]) => sea.height - shaped.samples[Math.round(y / 10 + shaped.settings.border) * shaped.settings.width + Math.round(x / 10 + shaped.settings.border)] * HEIGHT_STEP;
    const atSea = fords.filter((ford) => layers[ford.course][ford.station] === 0);

    assert.ok(plan.water.seas.length && atSea.length, 'no ford in a river at the sea\'s level');
    for (const ford of atSea) {
      const depth = getDepth(courses[ford.course].stations[ford.station].point);

      assert.ok(depth >= 4 && depth <= WADE_DEPTH, `a ford ${depth} deep`);
      assert.ok(!(shaped.ground.flags[shaped.ground.getCell(...ford.point)] & DEEP), 'a ford past wading');
    }
    const middles = courses.flatMap((course, index) =>
      course.stations.filter((station, at) => layers[index][at] === 0 && course.kind === 'river' && plan.grid.getEdgeDistance(...station.point) > 0 && atSea.every((ford) => Math.hypot(station.point[0] - ford.point[0], station.point[1] - ford.point[1]) > ford.halfLength + 250)),
    );
    const shallow = middles.filter((station) => getDepth(station.point) < 9);

    assert.ok(middles.length > 5 && shallow.length <= middles.length / 10, `${shallow.length} of ${middles.length} shallow`);
  });

  test('no shallow ridge curls through a lake where a river runs into it (key test)', () => {
    const settings = readPanelSettings({ archetype: 'lakeBasin', players: 4, width: 450, height: 450, seed: 1, options: {}, biomes: [] });

    assert.ok(!('refusal' in settings));
    const { plan, shaped } = generatePanelTerrain(settings, DEFAULT_TERRAIN_RULES);
    const { width } = shaped.settings;
    const surface = plan.water.levels[1] - WATER_BELOW_BANK;
    const depth = (at: number) => surface - shaped.samples[at] * HEIGHT_STEP;
    let ridge = 0;

    for (let at = 8 * width; at < shaped.samples.length - 8 * width; at++) {
      if (depth(at) < 3 && [1, width, width + 1, width - 1].some((step) => depth(at - 7 * step) > 7 && depth(at + 7 * step) > 7)) {
        ridge++;
      }
    }
    assert.ok(ridge < 80, `${ridge} samples of ridge`);
  });

  test('two levels meeting at a fall stay apart, and the upper never spills down the face', () => {
    const grid = createPlanGrid(60, 40, 0);
    const heights = Float32Array.from({ length: 60 * 40 }, (_, at) => {
      const row = Math.floor(at / 60);
      const column = at % 60;

      return row < 15 || row >= 25 ? 80 : column < 30 ? 55 : 5;
    });
    const upper = body(58, box(0, 100, 340, 300));
    const lower = body(8, box(260, 100, 590, 300));
    const outlined = outlineStandingWater([upper, lower], heights, grid);

    assert.strictEqual(outlined.length, 2);
    assert.deepStrictEqual(checkStandingWater(outlined), []);
    const higher = outlined.find((each) => each.height === 58)!;

    assert.ok(higher.points.every(([x]) => x < 30 * CELL_SIZE), 'the upper water stops at the lip');
  });

  test('a generated river valley has standing water that neither crosses itself nor overlaps, fish 9 above the bed and gushes at its falls (key test)', () => {
    const terrain = getTerrain({ archetype: 'riverValley' });
    const { standing } = terrain.shaped.water;

    assert.ok(standing.length > 0);
    assert.deepStrictEqual(checkStandingWater(standing), []);
    assert.ok(!terrain.validation.failures.some((each) => /Standing water/.test(each)));

    const built = buildGeneratedMap(terrain.shaped, {
      mapName: 'Map:Test',
      factions: [],
      factionSides: new Map(),
      world: { objects: getShippedObjectSets(['temperate']), budget: getWorldBudget(DEFAULT_OBJECT_LIMITS) },
    });
    const objects = built.world!.objects;
    const fish = objects.filter((object) => /fish/i.test(object.template));

    assert.ok(fish.length > 0);
    assert.ok(fish.every((each) => each.z === FISH_HEIGHT));
    const gushes = new Set(built.world!.spray.map(({ proxy }) => proxy));

    assert.ok(objects.some((object) => object.template === 'WtrflSteam' || gushes.has(object.template)));
    assert.ok(!objects.some((object) => (object.template === 'WtrflHaze' && !gushes.has('WtrflHaze')) || object.template === 'WtrRiplsSmall'), 'templates whose particles the game never shows');
  });

  test('key: a generated lake takes its shape from the ground, with bays and points rather than a disc, and its outline stays one valid loop', function () {
    this.timeout(120_000);
    const quotients: number[] = [];
    const solidities: number[] = [];

    for (const terrain of [1, 2, 3, 4].map((seed) => getTerrain({ archetype: 'lakeBasin', seed })).concat(getTerrain({ archetype: 'lakeBasin', players: 4, width: 450, height: 450 }))) {
      const { grid } = terrain.plan;
      const { standing } = terrain.shaped.water;
      const isInLake = (body: CarvedStandingWater) =>
        terrain.hydrology.lakeWet.some((wet, at) => wet === 1 && at % 5 === 0 && isInside(grid.toWorld(at % grid.width, Math.floor(at / grid.width)), body.points));
      const lakes = standing.filter((body) => getArea(body.points) > 70_000 && isInLake(body));

      assert.deepStrictEqual(checkStandingWater(standing), []);
      assert.ok(lakes.length >= 1, `seed ${terrain.plan.settings.seed}: no lake`);
      for (const lake of lakes) {
        const { quotient, solidity } = measureRoundness(lake.points);

        assert.ok(quotient < 0.85, `a lake as round as a disc: ${quotient}`);
        quotients.push(quotient);
        solidities.push(solidity);
      }
    }
    assert.ok(getMedian(quotients) < 0.7, `lakes' median roundness ${getMedian(quotients)}`);
    assert.ok(getMedian(solidities) < 0.9, `lakes' median solidity ${getMedian(solidities)}`);
  });

  test('key: a pond holds its planned area in one loop within its reach, with bays and points, its long axis along the low ground', () => {
    const grid = createPlanGrid(120, 120, 0);
    const centre: WorldPoint = [600, 600];
    const heights = Float32Array.from({ length: 120 * 120 }, (_, at) => 100 - 15 * Math.exp(-(((Math.floor(at / 120) * CELL_SIZE - centre[1]) / 150) ** 2)));
    const quotients: number[] = [];
    const solidities: number[] = [];
    let alongValley = 0;

    for (let seed = 1; seed <= 30; seed++) {
      const radius = 150;
      const pond = shapeLake({ centre, radius, top: 100, reach: radius * 1.22, margin: 90, seed }, grid, heights);
      const loops = outlineShores(measureShoreField(pond.wet, pond.width, pond.height), { width: pond.width, height: pond.height, border: 0 });
      let [sx, sy, sxx, syy, sxy, count] = [0, 0, 0, 0, 0, 0];

      pond.wet.forEach((wet, at) => {
        if (wet) {
          const [x, y] = grid.toWorld(pond.column + (at % pond.width), pond.row + Math.floor(at / pond.width));

          assert.ok(Math.hypot(x - centre[0], y - centre[1]) <= radius * 1.22 + 1, 'beyond its reach');
          [sx, sy, sxx, syy, sxy, count] = [sx + x, sy + y, sxx + x * x, syy + y * y, sxy + x * y, count + 1];
        }
      });
      const area = count * CELL_SIZE ** 2;
      const [mx, my] = [sx / count, sy / count];
      const axis = 0.5 * Math.atan2(2 * (sxy / count - mx * my), sxx / count - mx * mx - (syy / count - my * my));

      assert.strictEqual(loops.length, 1, `seed ${seed}: ${loops.length} loops`);
      assert.deepStrictEqual(checkStandingWater([{ kind: 'lake', height: 96, points: loops[0] }]), []);
      assert.ok(area > Math.PI * radius ** 2 * 0.7 && area < Math.PI * radius ** 2 * 1.1, `seed ${seed}: area ${area}`);
      quotients.push(measureRoundness(loops[0]).quotient);
      solidities.push(measureRoundness(loops[0]).solidity);
      alongValley += Math.abs(Math.sin(axis)) < Math.sin(Math.PI / 6) ? 1 : 0;
    }
    assert.ok(getMedian(quotients) < 0.85, `ponds' median roundness ${getMedian(quotients)}`);
    assert.ok(getMedian(solidities) < 0.95, `ponds' median solidity ${getMedian(solidities)}`);
    assert.ok(alongValley >= 21, `${alongValley} of 30 ponds lie along the valley`);
  });
});
