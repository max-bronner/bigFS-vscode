import { APRON_SINK } from '../../game/mapgen/terrain/dressFalls';
import './provideRetailUsage';
import * as assert from 'assert';
import type { PlannedObject } from '../../formats/map/mapBuilder';
import { buildGeneratedMap } from '../../game/mapgen/world/buildGeneratedMap';
import { getShippedObjectSets } from '../../game/mapgen/world/objectSets';
import { WOOD_FAIRNESS } from '../../game/mapgen/world/planForests';
import type { BridgePlan } from '../../game/mapgen/plan/planBridges';
import { checkBridgeLandings, findInnerBarriers, type GeneratedTerrain } from '../../game/mapgen/terrain/generateTerrain';
import { windLine } from '../../game/mapgen/plan/shapeCourse';
import { MESA_HEIGHTS } from '../../game/mapgen/terrain/raiseMountains';
import { getPlan, getTerrain } from './generatorFixtures';

const listFlows = (terrain: GeneratedTerrain, x: number, y: number): number[] =>
  terrain.hydrology.terraceWater.courses.flatMap(({ stations }) =>
    stations.flatMap(({ point }, at) => {
      const [a, b] = [stations[Math.max(0, at - 1)].point, stations[Math.min(stations.length - 1, at + 1)].point];

      return Math.hypot(point[0] - x, point[1] - y) < Math.max(100, stations[at].halfWidth + 60) ? [Math.atan2(b[1] - a[1], b[0] - a[0])] : [];
    }),
  );

const turnBetween = (a: number, b: number) => Math.abs(((((a - b) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);

const groundAt = (terrain: GeneratedTerrain, x: number, y: number) => {
  const [column, row] = terrain.plan.grid.toSample(x, y);

  return terrain.heights[Math.round(row) * terrain.plan.grid.width + Math.round(column)];
};

const groundBetween = (terrain: GeneratedTerrain, x: number, y: number) => {
  const { grid } = terrain.plan;
  const [column, row] = grid.toSample(x, y);
  const c0 = Math.min(grid.width - 2, Math.max(0, Math.floor(column)));
  const r0 = Math.min(grid.height - 2, Math.max(0, Math.floor(row)));
  const s = Math.min(1, Math.max(0, column - c0));
  const t = Math.min(1, Math.max(0, row - r0));
  const at = r0 * grid.width + c0;
  const { heights } = terrain;

  const [h00, h10, h01, h11] = [heights[at], heights[at + 1], heights[at + grid.width], heights[at + grid.width + 1]];

  return s >= t ? h00 + s * (h10 - h00) + t * (h11 - h10) : h00 + t * (h01 - h00) + s * (h11 - h01);
};

suite('Map generator dressing: details grouped as the shipped maps group them', () => {
  test('key: every foam on running water trails downstream from a stone, reed or tuft at its head, lying on the water', function () {
    this.timeout(120_000);
    const terrain = getTerrain({ archetype: 'riverValley' });
    const objects = terrain.hydrology.water.objects;
    const foams = objects.filter((object) => object.template === 'WaterRippleSpawn');
    const isAtHead = (object: PlannedObject, foam: PlannedObject) => {
      const distance = Math.hypot(object.x - foam.x, object.y - foam.y);

      return (/^(RockGrey|DarkRockGrey|GladdenFieldsShrub|EttenmoorsShrub|OptGrass|TreeDead|TreeLog)/.test(object.template) && distance <= 40) || (/^(WideWaterfall|WaterfallC)/.test(object.template) && distance <= 160);
    };

    assert.ok(foams.length >= 10, `${foams.length} foams`);
    for (const foam of foams) {
      const turn = Math.min(...listFlows(terrain, foam.x, foam.y).map((flow) => turnBetween(foam.angle, flow + Math.PI)));

      assert.ok(turn < Math.PI / 3, `foam at ${foam.x}, ${foam.y} turned ${turn} from the flow`);
      assert.ok(objects.some((other) => other !== foam && isAtHead(other, foam)), `foam at ${foam.x}, ${foam.y} has nothing at its head`);
      assert.ok(foam.z !== undefined && foam.z > 0, `foam at ${foam.x}, ${foam.y} lies under the water`);
    }
  });

  test('a waterfall model stands at its pool\'s foot, its lip at the upper water, foam at its foot', function () {
    this.timeout(120_000);
    const terrain = getTerrain({ archetype: 'riverValley' });
    const objects = terrain.hydrology.water.objects;
    const falls = objects.filter((object) => /^(WideWaterfall|WaterfallC)/.test(object.template));
    const levels = terrain.plan.water.levels;

    assert.ok(falls.length >= 2, `${falls.length} waterfalls`);
    for (const fall of falls) {
      const scale = fall.scale ?? 1;
      const back: [number, number] = [-Math.sin(fall.angle), Math.cos(fall.angle)];
      const lipZ = groundBetween(terrain, fall.x, fall.y) + (fall.z ?? 0) + 72 * scale;
      const lipGround = groundAt(terrain, fall.x + back[0] * 110 * scale, fall.y + back[1] * 110 * scale);

      assert.ok(levels.some((level) => Math.abs(level - 4 - APRON_SINK - lipZ) < 1.5), `${fall.template} lip at ${lipZ}, levels ${levels.join(', ')}`);
      assert.ok(lipGround > groundAt(terrain, fall.x, fall.y) + 20, 'the lip stands over the foot');
      assert.ok(objects.some((other) => other.template === 'WaterRippleSpawn' && Math.hypot(other.x - fall.x, other.y - fall.y) < 160), 'foam at the foot');
    }
  });

  test('key: a waterfall model stands flush against the steepest drop of its course, its sheet falling downstream', function () {
    this.timeout(120_000);
    let checked = 0;

    for (const terrain of [getTerrain({ archetype: 'riverValley' }), getTerrain({ archetype: 'lakeBasin', players: 4, width: 450, height: 450 })]) {
      const objects = terrain.hydrology.water.objects;
      const ground = (x: number, y: number) => groundBetween(terrain, x, y);

      for (const fall of objects.filter((object) => /^(WideWaterfall|WaterfallC)/.test(object.template))) {
        const course = terrain.hydrology.terraceWater.courses
          .map((each) => ({ each, distance: Math.min(...each.stations.map(({ point }) => Math.hypot(point[0] - fall.x, point[1] - fall.y) - each.stations[0].halfWidth)) }))
          .sort((a, b) => a.distance - b.distance)[0].each;
        const walk: { point: [number, number]; flow: [number, number] }[] = [];

        for (let at = 1; at < course.stations.length; at++) {
          const [a, b] = [course.stations[at - 1].point, course.stations[at].point];
          const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;

          for (let along = 0; along < length; along += 5) {
            const point: [number, number] = [a[0] + ((b[0] - a[0]) * along) / length, a[1] + ((b[1] - a[1]) * along) / length];

            if (Math.hypot(point[0] - fall.x, point[1] - fall.y) < 250) {
              walk.push({ point, flow: [(b[0] - a[0]) / length, (b[1] - a[1]) / length] });
            }
          }
        }
        let steepest = { drop: -Infinity, at: 0 };

        for (let at = 0; at + 2 < walk.length; at++) {
          const drop = ground(...walk[at].point) - ground(...walk[at + 2].point);

          if (drop > steepest.drop) {
            steepest = { drop, at: at + 1 };
          }
        }
        const { point, flow } = walk[steepest.at];
        const downstream = (fall.x - point[0]) * flow[0] + (fall.y - point[1]) * flow[1];
        const sheet: [number, number] = [Math.sin(fall.angle), -Math.cos(fall.angle)];

        assert.ok(steepest.drop > 15, `${fall.template} at ${fall.x}, ${fall.y}: no drop on its course, ${steepest.drop}`);
        assert.ok(downstream >= -5 && downstream <= 30, `${fall.template} at ${fall.x}, ${fall.y} stands ${downstream} downstream of its drop`);
        assert.ok(sheet[0] * flow[0] + sheet[1] * flow[1] > 0.9, `${fall.template} at ${fall.x}, ${fall.y} faces off the flow`);
        checked++;
      }
    }
    assert.ok(checked >= 3, `${checked} waterfalls`);
  });

  test('key: eddies follow a river along both banks as they do in Rhûn: a rock or trunk at the edge, foam on the water off it', function () {
    this.timeout(120_000);
    let anchors = 0;
    let foams = 0;
    let units = 0;
    const sides = new Set<number>();

    for (const terrain of [getTerrain({ archetype: 'riverValley' }), getTerrain({ players: 4, width: 450, height: 450, options: { crossings: { mode: 'set', value: 2 }, crossingKind: { mode: 'set', value: 'bridges' } } })]) {
      const { courses } = terrain.hydrology.terraceWater;
      const objects = terrain.hydrology.water.objects;

      units += courses.reduce((sum, { stations }) => sum + stations[stations.length - 1].along, 0);
      foams += objects.filter((object) => object.template === 'WaterRippleSpawn').length;
      for (const object of objects.filter(({ template, z }) => /^(RockGrey|TreeDead|TreeLog)/.test(template) && z !== undefined && z < 0)) {
        for (const { stations } of courses) {
          const station = stations.reduce((best, each) => (Math.hypot(each.point[0] - object.x, each.point[1] - object.y) < Math.hypot(best.point[0] - object.x, best.point[1] - object.y) ? each : best));
          const across = (object.x - station.point[0]) * station.normal[0] + (object.y - station.point[1]) * station.normal[1];

          if (Math.abs(Math.abs(across) - station.halfWidth) < station.halfWidth * 0.25) {
            anchors++;
            sides.add(Math.sign(across));
            break;
          }
        }
      }
    }

    assert.ok(foams / (units / 1000) >= 7 && foams / (units / 1000) <= 25, `${foams / (units / 1000)} foams a thousand units`);
    assert.ok(anchors / (units / 1000) >= 3, `${anchors / (units / 1000)} rocks and trunks at the banks a thousand units`);
    assert.strictEqual(sides.size, 2);
  });

  test('key: a stream grows from its source to its mouth and rises in a pool with boulders round it, in the mountains over a fall where they stand high enough', function () {
    this.timeout(300_000);
    let streams = 0;
    let grown = 0;
    let mountainFalls = 0;

    for (const seed of [1, 2, 3]) {
      const { streams: plan, plan: map, hydrology } = getTerrain({ archetype: 'mountainPass', width: 450, height: 450, seed });

      plan.streams.forEach(({ stations }, index) => {
        const mean = (from: number, to: number) => stations.slice(from, to).reduce((sum, { halfWidth }) => sum + halfWidth, 0) / (to - from);
        const third = Math.floor(stations.length / 3);
        const spring = plan.springs.find(({ centre }) => Math.hypot(centre[0] - stations[0].point[0], centre[1] - stations[0].point[1]) < 1);
        const [column, row] = map.grid.toSample(...stations[0].point);

        streams++;
        grown += mean(stations.length - third, stations.length) > mean(0, third) * 1.2 ? 1 : 0;
        if (spring) {
          const boulders = hydrology.water.objects.filter((object) => /^RockGrey/.test(object.template) && Math.hypot(object.x - spring.centre[0], object.y - spring.centre[1]) < spring.radius * 1.3);

          assert.ok(spring.radius > stations[0].halfWidth * 1.4, 'the pool is wider than the stream');
          assert.ok(boulders.length >= 5, `${boulders.length} boulders round a spring`);
        }
        mountainFalls += map.terraces.wild[Math.round(row) * map.grid.width + Math.round(column)] && plan.levels[index][0] > plan.levels[index][plan.levels[index].length - 1] ? 1 : 0;
      });
    }
    assert.ok(streams >= 4, `${streams} streams`);
    assert.ok(grown >= streams * 0.7, `${grown} of ${streams} streams grow`);
    assert.ok(mountainFalls >= 2, `${mountainFalls} streams fall out of the mountains`);
  });

  test('each ford holds footprints bank to bank, reeds in its shallows and foam behind a few of its stones', function () {
    this.timeout(120_000);
    const terrain = getTerrain({ archetype: 'riverValley' });
    const objects = terrain.hydrology.water.objects;

    assert.ok(terrain.hydrology.water.hasWaterGroups);
    for (const ford of terrain.hydrology.terraceWater.fords) {
      const near = (pattern: RegExp, reach: number) => objects.filter((object) => pattern.test(object.template) && Math.hypot(object.x - ford.point[0], object.y - ford.point[1]) < reach).length;

      assert.ok(near(/^Footprints$/, 220) >= 12, `${near(/^Footprints$/, 220)} footprints`);
      assert.ok(near(/^GladdenFieldsShrub/, ford.halfLength + 60) >= 4, `${near(/^GladdenFieldsShrub/, ford.halfLength + 60)} reeds`);
      assert.ok(near(/^WaterRippleSpawn$/, ford.halfLength + 60) >= 2, `${near(/^WaterRippleSpawn$/, ford.halfLength + 60)} foams`);
    }
  });

  test('key: a bridge lands on walkable ground the starts reach at both ends, and one that would not is a failure', function () {
    this.timeout(120_000);
    const terrain = getTerrain({ players: 4, width: 450, height: 450, options: { crossings: { mode: 'set', value: 2 }, crossingKind: { mode: 'set', value: 'bridges' } } });
    const { bridges } = terrain.hydrology.terraceWater;
    const origins = terrain.plan.anchors.starts;

    assert.ok(bridges.length >= 2, `${bridges.length} bridges`);
    assert.deepStrictEqual(checkBridgeLandings(terrain.shaped.walked, bridges, origins), []);
    assert.ok(!terrain.validation.failures.some((failure) => /bridge/.test(failure)), terrain.validation.failures.join('; '));
    const start = origins[0];
    const outward: [number, number] = [-Math.SQRT1_2, -Math.SQRT1_2];
    const stray: BridgePlan = { ...bridges[0], point: [start[0] + outward[0] * 300, start[1] + outward[1] * 300], direction: outward, model: { ...bridges[0].model, rampEnd: 900 } };

    assert.strictEqual(checkBridgeLandings(terrain.shaped.walked, [stray], origins).length, 1);
  });

  test('key: the players\' copies of a river meander each their own way, its ends and stations kept', () => {
    const line = Array.from({ length: 30 }, (_, at): [number, number] => [at * 40, 500]);
    const first = windLine(line, 1, 150, 500);
    const second = windLine(line, 2, 150, 500);
    const walled = windLine(line, 1, 150, 500, (_, [, y]) => Math.abs(y - 500) < 40);

    assert.strictEqual(first.length, line.length);
    assert.deepStrictEqual([first[0], first[29]], [line[0], line[29]]);
    assert.ok(first.some(([, y]) => Math.abs(y - 500) > 60), 'the copy swings off the line');
    assert.ok(first.some(([, y], at) => Math.abs(y - second[at][1]) > 40), 'two copies swing apart');
    assert.ok(first.every(([, y]) => Math.abs(y - 500) <= 150.01));
    assert.ok(walled.every(([, y]) => Math.abs(y - 500) < 40.01), 'a bend gives way where there is no room');
  });

  test('key: the world is laid for each player on their own, the wood still even within the forests\' tolerance', function () {
    this.timeout(180_000);
    const terrain = getTerrain({ archetype: 'lakeBasin', players: 4, width: 450, height: 450 });
    const { world } = buildGeneratedMap(terrain.shaped, {
      mapName: 'Map:Generated',
      factions: [],
      factionSides: new Map(),
      world: { objects: getShippedObjectSets(['temperate']), budget: { total: 4000, trees: 1000, shrubs: 1800, props: 3500, treeModels: 56, shrubModels: 56, propModels: 84 } },
    });
    const trees = world!.objects.filter((object) => object.role === 'tree');
    const { anchors } = terrain.plan;
    const copied = trees.filter((tree) =>
      anchors.getImages(tree.x, tree.y).every(([x, y]) => trees.some((other) => Math.hypot(other.x - x, other.y - y) < 4)),
    ).length;

    assert.ok(trees.length > 100, `${trees.length} trees`);
    assert.ok(copied / trees.length < 0.5, `${copied} of ${trees.length} trees stand at every image of theirs`);
    assert.ok(Math.max(...world!.wood) <= Math.min(...world!.wood) * WOOD_FAIRNESS + 1, `wood ${world!.wood.join(', ')}`);
    const captures = world!.objects.filter((object) => object.role === 'capture').map((object) => object.template).sort();

    assert.ok(captures.length % 4 === 0, `captures ${captures.join(', ')}`);
  });

  test('key: the steppe\'s mesas rise flat-topped within the mesa band, walled within a few cells', function () {
    this.timeout(120_000);
    const terrain = getTerrain({ archetype: 'openSteppe', players: 4, width: 450, height: 450, seed: 2, options: { river: { mode: 'set', value: 'none' }, lake: { mode: 'set', value: false } } });
    const { grid } = terrain.plan;
    const mesas = findInnerBarriers(terrain.sculpted.wild, grid);
    const ground = terrain.plan.water.levels[1];
    const tops: number[] = [];

    mesas.forEach((isMesa, at) => {
      const column = at % grid.width;
      const row = (at - column) / grid.width;
      const isCore = [-8, 8].every((d) => mesas[at + d] && mesas[at + d * grid.width]) && column > 8 && row > 8;

      if (isMesa && isCore) {
        tops.push(terrain.heights[at] - ground);
      }
    });
    assert.ok(tops.length > 100, `${tops.length} mesa top samples`);
    tops.sort((a, b) => a - b);
    const low = tops[Math.floor(tops.length * 0.1)];
    const high = tops[Math.floor(tops.length * 0.9)];

    assert.ok(low >= MESA_HEIGHTS[0] * 0.8 && high <= MESA_HEIGHTS[1] * 1.15, `mesa tops ${low} to ${high} over the ground`);
    assert.ok(high - low < 35, `mesa tops roll by ${high - low}`);
  });

  test('a lake basin\'s streams all feed its water, each rising in a pool and none ending in a pond of its own', function () {
    this.timeout(120_000);
    const terrain = getTerrain({ archetype: 'lakeBasin', players: 4, width: 450, height: 450 });

    assert.ok(terrain.streams.streams.length >= 1, `${terrain.streams.streams.length} streams`);
    assert.deepStrictEqual(terrain.streams.ponds.map((pond) => pond.centre), terrain.streams.springs.map((spring) => spring.centre));
    assert.strictEqual(terrain.streams.springs.length, terrain.streams.streams.length);
  });

  test('key: no region but the contested lowland sinks below every neighbour, a pit walled all round', function () {
    this.timeout(60_000);

    for (const seed of [1, 2, 3]) {
      const plan = getPlan({ archetype: 'highlandPlateaus', players: 4, width: 450, height: 450, seed });
      const { roles, layers, graph } = plan;

      graph.regions.forEach((region, at) => {
        const role = roles.roles[at];
        const around = region.neighbours.filter((other) => roles.roles[other] !== 'wild').map((other) => layers.layers[other]);

        if (role !== 'wild' && role !== 'contested' && role !== 'water' && role !== 'base' && around.length) {
          assert.ok(Math.min(...around) <= layers.layers[at], `seed ${seed}: ${role} region ${at} on layer ${layers.layers[at]} amid ${around.join(', ')}`);
        }
      });
    }
  });
});
