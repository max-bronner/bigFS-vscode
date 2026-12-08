import './provideRetailUsage';
import * as assert from 'assert';
import type { PlannedObject } from '../../formats/map/mapBuilder';
import { buildGeneratedMap } from '../../game/mapgen/world/buildGeneratedMap';
import { getShippedObjectSets } from '../../game/mapgen/world/objectSets';
import { WOOD_FAIRNESS } from '../../game/mapgen/world/planForests';
import type { BridgePlan } from '../../game/mapgen/plan/planBridges';
import { checkBridgeLandings, findInnerBarriers, type GeneratedTerrain } from '../../game/mapgen/terrain/generateTerrain';
import { meanderLine } from '../../game/mapgen/plan/planWater';
import { MESA_HEIGHTS } from '../../game/mapgen/terrain/raiseMountains';
import { getPlan, getTerrain } from './generatorFixtures';

const findFlow = (terrain: GeneratedTerrain, x: number, y: number) => {
  let best = { flow: 0, distance: Infinity, halfWidth: 0 };

  for (const course of terrain.hydrology.terraceWater.courses) {
    course.stations.forEach((station, at) => {
      const distance = Math.hypot(station.point[0] - x, station.point[1] - y);

      if (distance < best.distance) {
        const a = course.stations[Math.max(0, at - 1)].point;
        const b = course.stations[Math.min(course.stations.length - 1, at + 1)].point;

        best = { flow: Math.atan2(b[1] - a[1], b[0] - a[0]), distance, halfWidth: station.halfWidth };
      }
    });
  }
  return best;
};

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

      return (/^(RockGrey|DarkRockGrey|GladdenFieldsShrub|OptGrass)/.test(object.template) && distance <= 40) || (/^(WideWaterfall|WaterfallC)/.test(object.template) && distance <= 160);
    };

    assert.ok(foams.length >= 10, `${foams.length} foams`);
    for (const foam of foams) {
      const { flow } = findFlow(terrain, foam.x, foam.y);

      assert.ok(turnBetween(foam.angle, flow + Math.PI) < Math.PI / 3, `foam at ${foam.x}, ${foam.y} turned ${turnBetween(foam.angle, flow)} from the flow`);
      assert.ok(objects.some((other) => other !== foam && isAtHead(other, foam)), `foam at ${foam.x}, ${foam.y} has nothing at its head`);
      assert.ok(foam.z !== undefined && foam.z > 0, `foam at ${foam.x}, ${foam.y} lies under the water`);
    }
  });

  test('a waterfall model stands at its pool\'s foot, its lip at the upper water, steam and foam at its foot', function () {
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

      assert.ok(levels.some((level) => Math.abs(level - 4 - lipZ) < 1.5), `${fall.template} lip at ${lipZ}, levels ${levels.join(', ')}`);
      assert.ok(lipGround > groundAt(terrain, fall.x, fall.y) + 20, 'the lip stands over the foot');
      assert.ok(objects.some((other) => other.template === 'WtrflSteam' && Math.hypot(other.x - fall.x, other.y - fall.y) < 160), 'steam at the foot');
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
        assert.ok(
          objects.some((other) => other.template === 'WtrflSteam' && Math.hypot(other.x - fall.x, other.y - fall.y) < course.stations[0].halfWidth + 40),
          'steam at its foot',
        );
        checked++;
      }
    }
    assert.ok(checked >= 3, `${checked} waterfalls`);
  });

  test('key: foam gathers where the water runs fast, below falls, through fords and round bends, about as often as the shipped rivers hold it', function () {
    this.timeout(120_000);
    let foams = 0;
    let metres = 0;

    for (const terrain of [getTerrain({ archetype: 'riverValley' }), getTerrain({ players: 4, width: 450, height: 450, options: { crossings: { mode: 'set', value: 2 }, crossingKind: { mode: 'set', value: 'bridges' } } })]) {
      const { courses, layers, fords } = terrain.hydrology.terraceWater;
      const objects = terrain.hydrology.water.objects;
      const fast: { point: [number, number]; reach: number }[] = fords.map((ford) => ({ point: ford.point, reach: ford.halfLength + 80 }));

      courses.forEach((course, index) => {
        const { stations } = course;
        const headingAt = (at: number) => {
          const [ax, ay] = stations[Math.max(0, at - 1)].point;
          const [bx, by] = stations[Math.min(stations.length - 1, at + 1)].point;

          return Math.atan2(by - ay, bx - ax);
        };

        metres += stations[stations.length - 1].along;
        stations.forEach((station, at) => {
          const turn = headingAt(Math.min(stations.length - 1, at + 3)) - headingAt(Math.max(0, at - 3));

          if (at > 0 && layers[index][at] !== layers[index][at - 1]) {
            fast.push({ point: station.point, reach: 400 });
          } else if (Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) >= 0.5) {
            fast.push({ point: station.point, reach: station.halfWidth + 40 });
          }
        });
      });
      for (const foam of objects.filter((object) => object.template === 'WaterRippleSpawn')) {
        assert.ok(
          fast.some(({ point, reach }) => Math.hypot(point[0] - foam.x, point[1] - foam.y) <= reach),
          `foam at ${foam.x}, ${foam.y} on slow water`,
        );
        foams++;
      }
    }
    const perKilometre = foams / (metres / 1000);

    assert.ok(perKilometre >= 1.5 && perKilometre <= 6, `${perKilometre} foams a kilometre`);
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
    const first = meanderLine(line, 1);
    const second = meanderLine(line, 2);

    assert.strictEqual(first.length, line.length);
    assert.deepStrictEqual([first[0], first[29]], [line[0], line[29]]);
    assert.ok(first.some(([, y]) => Math.abs(y - 500) > 15), 'the copy swings off the line');
    assert.ok(first.some(([, y], at) => Math.abs(y - second[at][1]) > 15), 'two copies swing apart');
    assert.ok(first.every(([, y]) => Math.abs(y - 500) <= 55.01));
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
    const terrain = getTerrain({ archetype: 'openSteppe', players: 4, width: 450, height: 450, seed: 2 });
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

  test('a lake basin\'s streams all feed its water, none ending in a pond of its own', function () {
    this.timeout(120_000);
    const terrain = getTerrain({ archetype: 'lakeBasin', players: 4, width: 450, height: 450 });

    assert.ok(terrain.streams.streams.length >= 1, `${terrain.streams.streams.length} streams`);
    assert.strictEqual(terrain.streams.ponds.length, 0);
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
