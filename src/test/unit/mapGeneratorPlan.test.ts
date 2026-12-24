import './provideRetailUsage';
import * as assert from 'assert';
import { HEIGHT_STEP } from '../../game/mapgen/terrain/shapedTerrain';
import { buildGeneratedMap } from '../../game/mapgen/world/buildGeneratedMap';
import { ARCHETYPES } from '../../game/mapgen/archetypes/listArchetypes';
import type { Archetype } from '../../game/mapgen/archetypes/archetypeTypes';
import { growRoles } from '../../game/mapgen/plan/growRoles';
import { DEFAULT_PLAN_RULES, planAnchors, planMap } from '../../game/mapgen/plan/planMap';
import { getRoomRadius } from '../../game/mapgen/plan/layTerraces';
import { getEdgeKey, planRegions } from '../../game/mapgen/plan/planRegions';
import { DOMINANT_SHARE, MAX_RIM_STYLES } from '../../game/mapgen/plan/planRims';
import { getStageSeed } from '../../game/mapgen/plan/stageSeeds';
import { createPlanGrid, measureChamfer } from '../../game/mapgen/plan/planGrid';
import { readMapSurveyInput } from '../../game/mapsurvey/readMapSurveyInput';
import { surveyMap } from '../../game/mapsurvey/surveyMap';
import { getPlan, getTerrain, settingsFor } from './generatorFixtures';
import { shapeRiverWidths } from '../../game/mapgen/plan/planWater';
import { toStations } from '../../game/mapgen/plan/planWaterCourses';

const listRegions = (roles: { roles: string[]; owners: number[] }, role: string, owner?: number) =>
  roles.roles.flatMap((each, region) => (each === role && (owner === undefined || roles.owners[region] === owner) ? [region] : []));

suite('Map generator plan', () => {
  test('a 390-cell square playable area holds about 150 regions, each joined to its neighbours both ways', function () {
    this.timeout(30_000);
    const settings = settingsFor({ players: 0, width: 450, height: 450 });
    const anchors = planAnchors(settings, DEFAULT_PLAN_RULES);
    const graph = planRegions(createPlanGrid(450, 450, 30), anchors, 7, anchors.starts);

    assert.ok(graph.regions.length >= 128 && graph.regions.length <= 172, `${graph.regions.length} regions`);
    graph.regions.forEach((region, at) => {
      assert.ok(region.neighbours.length > 0, `region ${at} has no neighbour`);
      region.neighbours.forEach((next) => assert.ok(graph.regions[next].neighbours.includes(at) && graph.edges.has(getEdgeKey(at, next))));
    });
    assert.ok(graph.regions.every((region) => region.samples > 0));
  });

  test('regions, roles and layers are the same under the layout\'s turns and mirrors, their outlines each player\'s own', function () {
    this.timeout(30_000);

    for (const given of [
      { archetype: 'lakeBasin', players: 4, width: 450, height: 450 },
      { archetype: 'riverValley', players: 2, symmetry: 'mirror', layout: 'lines' },
      { archetype: 'highlandPlateaus', players: 3, width: 450, height: 450 },
    ] as const) {
      const plan = getPlan(given);
      const { graph, roles, layers } = plan;

      graph.images.forEach((images, region) =>
        images.forEach((image, turn) => {
          assert.strictEqual(roles.roles[image], roles.roles[region], `${given.archetype}: region ${region}'s image ${turn} is ${roles.roles[image]}, not ${roles.roles[region]}`);
          assert.strictEqual(layers.layers[image], layers.layers[region]);
        }),
      );
      const { grid } = plan;
      let same = 0;
      let total = 0;

      for (let row = grid.border; row < grid.height - grid.border; row += 3) {
        for (let column = grid.border; column < grid.width - grid.border; column += 3) {
          const region = graph.labels[row * grid.width + column];

          plan.anchors.getImages(...grid.toWorld(column, row)).forEach(([x, y], turn) => {
            const [c, r] = grid.toSample(x, y);
            const image = graph.labels[Math.round(r) * grid.width + Math.round(c)];

            total++;
            same += image === graph.images[region][turn] ? 1 : 0;
          });
        }
      }
      assert.ok(same / total > 0.85, `${given.archetype}: ${same} of ${total} samples' images match`);
      if (given.players !== 3) {
        assert.ok(same / total < 0.99, `${given.archetype}: ${same} of ${total} samples' images match, the outlines copied exactly`);
      }
    }
  });

  test('base lands are each one piece, never touch another, and grow alike when the players take turns', function () {
    this.timeout(30_000);
    const settings = settingsFor({ archetype: 'openSteppe', players: 4, width: 450, height: 450, symmetry: 'none', layout: 'free', seed: 3 });
    const plan = planMap(settings);
    const { graph, roles } = plan;

    roles.starts.forEach((_, player) => {
      const own = new Set(listRegions(roles, 'base', player));
      const seen = new Set([roles.startRegions[player]]);
      const queue = [roles.startRegions[player]];

      while (queue.length) {
        for (const next of graph.regions[queue.pop()!].neighbours) {
          if (own.has(next) && !seen.has(next)) {
            seen.add(next);
            queue.push(next);
          }
        }
      }
      assert.strictEqual(seen.size, own.size, `player ${player + 1}'s base land is in pieces`);
      for (const region of own) {
        assert.ok(graph.regions[region].neighbours.every((next) => roles.roles[next] !== 'base' || roles.owners[next] === player));
      }
    });
    const shares = roles.baseShares;

    assert.ok(Math.max(...shares) / Math.min(...shares) <= 1.1, `base shares ${shares.join(', ')}`);
  });

  test('key: a land grown whole before the next takes the room the others need, so the turns keep the shares within 10%', function () {
    this.timeout(30_000);
    const greedy: Archetype = { ...ARCHETYPES.find((each) => each.id === 'openSteppe')!, roles: [{ role: 'base', share: [0.85, 0.9], clumping: 1 }] };
    const settings = { ...settingsFor({ players: 4, width: 450, height: 450, symmetry: 'none', layout: 'ring', seed: 3 }), archetype: greedy };
    const anchors = planAnchors(settings, DEFAULT_PLAN_RULES);
    const graph = planRegions(createPlanGrid(450, 450, 30), anchors, getStageSeed(3, 'regions'), anchors.starts);
    const spread = (takeTurns: boolean) => {
      const { baseShares } = growRoles(graph, anchors, greedy, anchors.starts, 4, 5, { takeTurns });

      return Math.max(...baseShares) / Math.min(...baseShares);
    };

    assert.ok(spread(true) <= 1.1, `with turns ${spread(true)}`);
    assert.ok(spread(false) > 1.1, `without turns ${spread(false)}`);
  });

  test('every archetype keeps to at most three rim styles, one covering half the rim length or more', function () {
    this.timeout(60_000);

    for (const archetype of ARCHETYPES) {
      for (const seed of [1, 2, 3, 4]) {
        const plan = planMap(settingsFor({ archetype: archetype.id, seed, options: { layers: { mode: 'set', value: 2 } } }));
        const { lengths, styles } = plan.rims;
        const total = Object.values(lengths).reduce((sum, length) => sum + (length ?? 0), 0);

        assert.ok(styles.length <= MAX_RIM_STYLES, `${archetype.id} seed ${seed}: ${styles.join(', ')}`);
        if (total) {
          assert.ok((lengths[styles[0]] ?? 0) / total >= DOMINANT_SHARE, `${archetype.id} seed ${seed}: ${JSON.stringify(lengths)}`);
        }
      }
    }
  });

  test('routes climb by ramps of the shipped gradients, the routes between players as wide as the chokes ask', function () {
    this.timeout(180_000);

    for (const chokes of ['narrow', 'open'] as const) {
      const plan = planMap(settingsFor({ archetype: 'highlandPlateaus', players: 4, width: 450, height: 450, options: { chokes: { mode: 'set', value: chokes } } }));
      const { ramps } = plan.routes;

      assert.ok(ramps.length > 0);
      for (const ramp of ramps) {
        const gradient = (ramp.rise * plan.settings.layerStep) / ramp.length;

        assert.ok(gradient >= 0.2 && gradient <= 0.35, `gradient ${gradient}`);
        assert.ok(ramp.width >= 160 && ramp.width <= 600, `width ${ramp.width}`);
      }
    }
    const chokesFor = (chokes: 'narrow' | 'open', archetype: 'riverValley' | 'lakeBasin', seed: number) =>
      planMap(settingsFor({ archetype, players: 4, width: 450, height: 450, seed, options: { chokes: { mode: 'set', value: chokes } } })).routes.chokes;
    const mean = (widths: number[]) => widths.reduce((sum, width) => sum + width, 0) / widths.length;
    const pairs = ([['riverValley', 1], ['riverValley', 6], ['riverValley', 7], ['lakeBasin', 6]] as const)
      .map(([archetype, seed]) => ({ narrow: chokesFor('narrow', archetype, seed), open: chokesFor('open', archetype, seed) }))
      .filter(({ narrow, open }) => narrow.length && open.length);

    assert.ok(pairs.length, 'the routes between players climb by ramps');
    for (const { narrow } of pairs) {
      assert.ok(narrow.every((width) => width <= 320 * 1.1), `narrow chokes ${narrow.join(', ')}`);
    }
    assert.ok(
      pairs.some(({ narrow, open }) => mean(open) > mean(narrow)),
      pairs.map(({ narrow, open }) => `open ${open.join(', ')} against narrow ${narrow.join(', ')}`).join('; '),
    );
  });

  test('each stage draws from its own seed: a rim setting moves no region, role or layer, and the same seed makes the same plan', function () {
    this.timeout(30_000);
    const first = getPlan({ archetype: 'lakeBasin', players: 4, width: 450, height: 450 });
    const again = planMap(settingsFor({ archetype: 'lakeBasin', players: 4, width: 450, height: 450 }));
    const restyled = planMap(settingsFor({ archetype: 'lakeBasin', players: 4, width: 450, height: 450, options: { rims: { mode: 'set', value: 'cliffs' } } }));

    assert.deepStrictEqual(again.graph.labels, first.graph.labels);
    assert.deepStrictEqual(again.rims.rims, first.rims.rims);
    assert.deepStrictEqual(restyled.graph.labels, first.graph.labels);
    assert.deepStrictEqual(restyled.roles.roles, first.roles.roles);
    assert.deepStrictEqual(restyled.layers.layers, first.layers.layers);
    assert.notDeepStrictEqual(
      restyled.rims.rims.map((rim) => rim.style),
      first.rims.rims.map((rim) => rim.style),
    );
    const stages = ['regions', 'roles', 'layers', 'rims', 'routes', 'terrain'] as const;

    assert.strictEqual(new Set(stages.map((stage) => getStageSeed(1, stage))).size, stages.length);
  });

  test('terraces stand at round heights and every start reaches every other', function () {
    this.timeout(60_000);
    const terrain = getTerrain({ archetype: 'highlandPlateaus', players: 4, width: 450, height: 450 }, { candidate: 1 });
    const { plan, samples } = terrain;

    assert.ok(plan.layers.heights.every((height) => height % 10 === 0), plan.layers.heights.join('/'));
    for (const [x, y] of plan.anchors.starts) {
      const [column, row] = plan.grid.toSample(x, y);
      const at = Math.round(row) * plan.settings.width + Math.round(column);

      assert.ok(Math.abs(samples[at] * HEIGHT_STEP - plan.layers.heights[terrain.sculpted.layers[at]]) < 0.1);
    }
    assert.ok(!terrain.validation.failures.some((failure) => /reached/.test(failure)), terrain.validation.failures.join('; '));
    assert.ok(terrain.farmRoom.capacity.every((capacity) => capacity >= 3), `farm room ${terrain.farmRoom.capacity.join('/')}`);
  });

  test('key: no walkable cell is left that no start reaches, and some would be without the inaccessibility pass', function () {
    this.timeout(180_000);
    const survey = (terrain: ReturnType<typeof getTerrain>) =>
      surveyMap(readMapSurveyInput(buildGeneratedMap(terrain.shaped, { mapName: 'Map:Generated', factions: [], factionSides: new Map() }).map)!);
    let checked = 0;

    for (const seed of [2, 1, 3, 4]) {
      const given = { archetype: 'highlandPlateaus', players: 4, width: 450, height: 450, seed, options: { river: { mode: 'set', value: 'none' }, lake: { mode: 'set', value: false } } } as const;
      const unmarked = getTerrain(given, { candidate: 0, markUnreachable: false });

      if (survey(unmarked).passability.unreachableCells > 0) {
        assert.strictEqual(survey(getTerrain(given, { candidate: 0 })).passability.unreachableCells, 0);
        checked++;
        break;
      }
    }
    assert.strictEqual(checked, 1, 'no map left a cell unreached without the pass');
  });

  test('slope bands are walkable inclines the survey tells apart from cliffs', function () {
    this.timeout(60_000);
    const terrain = getTerrain({ archetype: 'lakeBasin', players: 4, width: 450, height: 450, options: { rims: { mode: 'set', value: 'slopeBands' } } });
    const survey = surveyMap(readMapSurveyInput(buildGeneratedMap(terrain.shaped, { mapName: 'Map:Generated', factions: [], factionSides: new Map() }).map)!);

    assert.strictEqual(terrain.plan.rims.styles[0], 'slopeBand');
    assert.ok(survey.rims.lengths.slopeBand > 0, JSON.stringify(survey.rims.lengths));
    assert.ok(survey.slopes.reachedP99 <= 0.5, `slope p99 ${survey.slopes.reachedP99}`);
    assert.strictEqual(survey.passability.unreachableCells, 0);
  });

  test('key: each base on highland plateaus holds the three farms the map check packs on the first candidate, its farm room merged whole', function () {
    this.timeout(240_000);

    for (const given of [
      { players: 2, seed: 4 },
      { players: 4, seed: 2 },
      { players: 4, seed: 8 },
      { players: 8, seed: 9 },
    ]) {
      const side = given.players <= 2 ? 300 : given.players <= 4 ? 450 : 600;
      const terrain = getTerrain({ archetype: 'highlandPlateaus', width: side, height: side, options: { river: { mode: 'set', value: 'none' }, lake: { mode: 'set', value: false } }, ...given }, { candidate: 0 });

      assert.ok(Math.min(...terrain.validation.farms) >= 3, `${given.players}p seed ${given.seed}: farms ${terrain.validation.farms.join(', ')}`);
    }
  });

  test('a plateau merged round its farms has no lobes: its outline is its own closing', function () {
    this.timeout(60_000);
    const plan = getPlan({ archetype: 'highlandPlateaus', players: 4, width: 450, height: 450, seed: 2, options: { river: { mode: 'set', value: 'none' }, lake: { mode: 'set', value: false } } });
    const { width, height } = plan.grid;
    const [sx, sy] = plan.grid.toSample(...plan.anchors.starts[0]);
    const own = new Uint8Array(width * height);
    const queue = [Math.round(sy) * width + Math.round(sx)];

    own[queue[0]] = 1;
    while (queue.length) {
      const at = queue.pop()!;

      for (const next of [at + 1, at - 1, at + width, at - width]) {
        if (next >= 0 && next < own.length && !own[next] && plan.terraces.merged[next]) {
          own[next] = 1;
          queue.push(next);
        }
      }
    }
    const radius = 12;
    const outside = measureChamfer(own, width, height, 1);
    const closed = measureChamfer(Uint8Array.from(outside, (distance) => (distance <= radius ? 1 : 0)), width, height, 0);
    const area = own.reduce((sum, value) => sum + value, 0);
    const closedArea = closed.reduce((sum, distance) => sum + (distance > radius ? 1 : 0), 0);

    assert.ok(area / closedArea > 0.985, `the plateau fills ${area} of its closing's ${closedArea} samples`);
  });

  test('the painting lists the starts and the plan sites the starts reach, each with its layer, the sites apart and out of the farm room', function () {
    this.timeout(60_000);
    const terrain = getTerrain({ archetype: 'openSteppe', players: 4, width: 450, height: 450 }, { candidate: 0 });
    const { places } = terrain.shaped.graph;
    const sites = places.filter((place) => place.kind !== 'start');
    const room = getRoomRadius(DEFAULT_PLAN_RULES.castleRadius, DEFAULT_PLAN_RULES.farmRadius);

    assert.strictEqual(places.filter((place) => place.kind === 'start').length, 4);
    assert.strictEqual(terrain.shaped.terraces.placeLayers.length, places.length);
    assert.ok(sites.some((place) => place.kind === 'expansion' || place.kind === 'centre') && sites.some((place) => place.kind === 'creep'), sites.map((place) => place.kind).join());
    assert.ok(sites.every((site) => terrain.plan.sites.includes(site)));
    for (const site of sites) {
      assert.ok(terrain.plan.anchors.starts.every(([x, y]) => Math.hypot(x - site.point[0], y - site.point[1]) >= room), 'a site in a farm room');
      assert.ok(sites.every((other) => other === site || Math.hypot(other.point[0] - site.point[0], other.point[1] - site.point[1]) >= 500), 'two sites side by side');
    }
  });

  test('key: a river widens round a bend where its valley has room, and not where the bank would be squeezed against the terrace', () => {
    const points: [number, number][] = [];
    let [x, y, heading] = [0, 0, 0];

    for (let at = 0; at < 50; at++) {
      points.push([x, y]);
      heading += at >= 20 && at < 32 ? Math.PI / 2 / 12 : 0;
      [x, y] = [x + Math.cos(heading) * 40, y + Math.sin(heading) * 40];
    }
    const widths = (hasRoom: boolean) => {
      const stations = toStations(points, () => 90);

      shapeRiverWidths(stations, stations.map(() => false), false, () => hasRoom);
      return stations.map((station) => station.halfWidth);
    };
    const roomy = widths(true);
    const cramped = widths(false);

    assert.ok(roomy[26] > roomy[8] * 1.15, `the bend ${roomy[26]}, the straight run ${roomy[8]}`);
    assert.ok(roomy.slice(1).every((width, at) => Math.abs(width - roomy[at]) < 6), 'the width changes gradually');
    assert.ok(cramped.every((width) => width === 90), 'a cramped bend stays as wide as the run');
    const gorge = toStations(Array.from({ length: 40 }, (_, at): [number, number] => [at * 40, 0]), () => 90);

    shapeRiverWidths(gorge, gorge.map((_, at) => at < 10), false, () => true);
    assert.ok(gorge[2].halfWidth < 80 && gorge[16].halfWidth === 90, `the gorge ${gorge[2].halfWidth}, below it ${gorge[16].halfWidth}`);
  });

  test('key: a river widens towards the lake it ends in, narrows in its gorge, and changes width gradually', function () {
    this.timeout(60_000);
    const plans = [getPlan(), getPlan({ players: 4, width: 450, height: 450 })];
    let gorges = 0;
    let mouths = 0;

    for (const plan of plans) {
      const { water, grid, graph } = plan;
      const gorge = new Set(water.gorges);

      water.courses.forEach((course) => {
        const { stations } = course;
        const median = [...stations.map((station) => station.halfWidth)].sort((a, b) => a - b)[Math.floor(stations.length / 2)];
        const isInGorge = (at: number) => {
          const [column, row] = grid.toSample(...stations[at].point);
          const sample = Math.round(row) * grid.width + Math.round(column);

          return column < grid.border || row < grid.border || column >= grid.width - grid.border || row >= grid.height - grid.border || gorge.has(graph.labels[sample]);
        };

        for (let at = 1; at < stations.length; at++) {
          assert.ok(Math.abs(stations[at].halfWidth - stations[at - 1].halfWidth) < 12, `the width jumps ${stations[at].halfWidth - stations[at - 1].halfWidth} at station ${at}`);
        }
        const inner = stations.map((_, at) => at).filter((at) => at >= 5 && isInGorge(at) && isInGorge(at - 5) && (at + 5 >= stations.length || isInGorge(at + 5)));

        for (const at of inner) {
          assert.ok(stations[at].halfWidth < median, `station ${at} in a gorge is ${stations[at].halfWidth}, the median ${median}`);
          gorges++;
        }
        if (course.endsInLake) {
          assert.ok(stations[stations.length - 1].halfWidth > median * 1.15, `the mouth ${stations[stations.length - 1].halfWidth} against the median ${median}`);
          mouths++;
        }
      });
    }
    assert.ok(gorges > 0 && mouths > 0, `${gorges} gorge stations, ${mouths} mouths`);
  });
});
