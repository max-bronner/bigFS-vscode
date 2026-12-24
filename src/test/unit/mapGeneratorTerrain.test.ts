import './provideRetailUsage';
import * as assert from 'assert';
import { CELL_SIZE, isPassable } from '../../formats/map/mapGround';
import { labelRegions } from '../../formats/map/mapCheck';
import { parseMap, writeMap } from '../../formats/map/mapFile';
import { DEFAULT_WAVE } from '../../formats/map/mapWaterEdit';
import { buildGeneratedMap } from '../../game/mapgen/world/buildGeneratedMap';
import { createPlanGrid, measureChamfer } from '../../game/mapgen/plan/planGrid';
import type { MountainLevel } from '../../game/mapgen/archetypes/archetypeTypes';
import { erodeTerrain } from '../../game/mapgen/terrain/erodeTerrain';
import { measureFlow } from '../../game/mapgen/terrain/flowStreams';
import type { GeneratedTerrain } from '../../game/mapgen/terrain/generateTerrain';
import type { GenerationSettings } from '../../game/mapgen/generationSettings';
import { getRoomRadius } from '../../game/mapgen/plan/layTerraces';
import { DEFAULT_PLAN_RULES, planAnchors } from '../../game/mapgen/plan/planMap';
import { MOUNTAIN_BANDS, raiseMountains } from '../../game/mapgen/terrain/raiseMountains';
import { readMapSurveyInput } from '../../game/mapsurvey/readMapSurveyInput';
import { surveyMap, type MapSurvey } from '../../game/mapsurvey/surveyMap';
import { getTerrain, settingsFor } from './generatorFixtures';

interface BuiltMap {
  terrain: GeneratedTerrain;
  bytes: Uint8Array;
  survey: MapSurvey;
}

const built = new Map<string, BuiltMap>();

const buildMap = (given: Partial<GenerationSettings>): BuiltMap => {
  const key = JSON.stringify(given);
  const found = built.get(key);

  if (found) {
    return found;
  }
  const terrain = getTerrain(given);
  const { bytes, map } = buildGeneratedMap(terrain.shaped, { mapName: 'Map:Generated', factions: [], factionSides: new Map() });
  const made = { terrain, bytes, survey: surveyMap(readMapSurveyInput(map)!) };

  built.set(key, made);
  return made;
};

const makeMountain = () => {
  const settings = settingsFor({ players: 0, width: 140, height: 140, border: 10 });
  const anchors = planAnchors(settings, DEFAULT_PLAN_RULES);
  const grid = createPlanGrid(140, 140, 10);
  const count = 140 * 140;
  const wild = new Uint8Array(count);
  const kept = new Uint8Array(count);

  for (let at = 0; at < count; at++) {
    const column = at % 140;
    const row = Math.floor(at / 140);

    wild[at] = Math.hypot(column - 60, row - 70) < 35 ? 1 : 0;
    kept[at] = Math.hypot(column - 110, row - 70) < 12 ? 1 : 0;
  }
  return { settings, anchors, grid, wild, kept, count };
};

suite('Map generator terrain: mountains, erosion and water', () => {
  test('key: erosion changes the mountains and a narrow foot band only, leaving every walkable sample beyond it to the bit', function () {
    const { anchors, grid, wild, kept, count } = makeMountain();
    const heights = new Float32Array(count).fill(100);

    raiseMountains(heights, { grid, anchors, wild, level: 'medium', seed: 3 });
    const before = Float32Array.from(heights);
    const report = erodeTerrain(heights, { grid, anchors, wild, kept, seed: 5 });
    const fromWild = measureChamfer(wild, 140, 140, 1);
    let changed = 0;

    assert.ok(report.droplets > 0);
    for (let at = 0; at < count; at++) {
      if (wild[at]) {
        changed += Math.abs(heights[at] - before[at]) > 0.01 ? 1 : 0;
      } else if (fromWild[at] > 2 || kept[at]) {
        assert.strictEqual(heights[at], before[at], `sample ${at} ${fromWild[at]} from the mountain moved`);
      } else {
        assert.ok(heights[at] >= before[at] && heights[at] <= before[at] + 15, `foot sample ${at}: ${before[at]} to ${heights[at]}`);
      }
    }
    assert.ok(changed > 200, `${changed} mountain samples eroded`);
  });

  test('mountains rise within the band each setting gives, higher settings higher', function () {
    const { anchors, grid, count } = makeMountain();
    const wild = Uint8Array.from({ length: count }, (_, at) => (Math.min(at % 140, Math.floor(at / 140), 139 - (at % 140), 139 - Math.floor(at / 140)) > 4 ? 1 : 0));
    const tops: number[] = [];

    for (const level of ['low', 'medium', 'high'] as MountainLevel[]) {
      const heights = new Float32Array(count).fill(100);

      raiseMountains(heights, { grid, anchors, wild, level, seed: 9 });
      const top = Math.max(...heights) - 100;
      const [least, most] = MOUNTAIN_BANDS[level];

      assert.ok(top >= least * 0.8 && top <= most, `${level}: summit ${top} outside ${least} to ${most}`);
      tops.push(top);
    }
    assert.ok(tops[0] < tops[1] && tops[1] < tops[2], `summits ${tops.join(', ')}`);
  });

  test("a map's stages log their time, and its mountains erode", function () {
    this.timeout(120_000);
    const terrain = getTerrain();

    for (const [stage, time] of Object.entries(terrain.timings)) {
      assert.ok(Number.isFinite(time) && time >= 0, `${stage}: ${time}`);
    }
    assert.ok(terrain.erosion.droplets > 0);
  });

  test('each archetype passes validation, its cliffs within 3 to 15% and its mountains in their band, and saves back byte for byte', function () {
    this.timeout(300_000);

    for (const given of [
      { archetype: 'riverValley' },
      { archetype: 'highlandPlateaus', players: 4, width: 450, height: 450 },
      { archetype: 'lakeBasin', players: 4, width: 450, height: 450 },
      { archetype: 'openSteppe', players: 4, width: 450, height: 450 },
    ] as const) {
      const { terrain, bytes, survey } = buildMap(given);
      const [least, most] = MOUNTAIN_BANDS[terrain.plan.settings.mountains];

      assert.deepStrictEqual([...terrain.plan.roles.failures, ...terrain.validation.failures], [], given.archetype);
      assert.ok(survey.slopes.cliff >= 0.03 && survey.slopes.cliff <= 0.15, `${given.archetype}: cliff share ${survey.slopes.cliff}`);
      assert.ok(survey.heights.mountainAbove >= least * 0.6 && survey.heights.mountainAbove <= most + 100, `${given.archetype}: mountains +${survey.heights.mountainAbove}`);
      assert.ok(survey.passability.unreachableCells <= 4, `${given.archetype}: ${survey.passability.unreachableCells} cells no start reaches`);
      assert.deepStrictEqual(writeMap(parseMap(bytes)), bytes, `${given.archetype} saves back as written`);
    }
  });

  test('key: fords are 2 to 3 deep under their standing water, deep enough for the environment to draw it over them, and join the banks either side', function () {
    this.timeout(120_000);
    const { terrain, survey, bytes } = buildMap({ archetype: 'riverValley' });
    const environment = parseMap(bytes).environment!;
    const { plan, hydrology, shaped } = terrain;
    const labels = labelRegions(shaped.walked);
    const ground = shaped.walked;

    assert.ok(hydrology.terraceWater.fords.length >= 2, `${hydrology.terraceWater.fords.length} fords`);
    assert.ok(survey.water.crossings >= 1, `${survey.water.crossings} crossings`);
    assert.ok(survey.water.crossingDepth! >= 1.5 && survey.water.crossingDepth! <= 3.5, `crossing depth ${survey.water.crossingDepth}`);
    for (const ford of hydrology.terraceWater.fords) {
      const { point, normal, halfWidth } = hydrology.terraceWater.courses[ford.course].stations[ford.station];
      const [column, row] = plan.grid.toSample(...point);
      const body = plan.water.levels[hydrology.terraceWater.layers[ford.course][ford.station]] - 5;
      const depth = body - terrain.heights[Math.round(row) * plan.settings.width + Math.round(column)];

      assert.ok(depth >= 2 && depth <= 3.05, `ford depth ${depth}`);
      assert.ok(depth / environment.waterMaxAlphaDepth! >= 0.8, `ford depth ${depth} against the environment's ${environment.waterMaxAlphaDepth}`);
      const banks = [-1, 1].map((side) => ground.getCell(point[0] + normal[0] * side * (halfWidth + 40), point[1] + normal[1] * side * (halfWidth + 40)));

      assert.ok(banks.every((cell) => isPassable(ground, cell)), 'both banks are walkable');
      assert.strictEqual(labels[banks[0]], labels[banks[1]], 'the ford joins its banks');
    }
  });

  test('every river arm takes the crossings asked, as fords or bridges by the setting', function () {
    this.timeout(120_000);

    for (const crossingKind of ['fords', 'bridges'] as const) {
      const plan = getTerrain({ players: 4, width: 450, height: 450, options: { crossings: { mode: 'set', value: 2 }, crossingKind: { mode: 'set', value: crossingKind } } }, { candidate: 0 }).plan;
      const { fords, bridges } = plan.crossings;

      assert.ok(plan.water.courses.length >= 3);
      plan.water.courses.forEach((_, course) => {
        const count = [...fords, ...bridges].filter((crossing) => crossing.course === course).length;

        assert.ok(count >= 1 && count <= 2, `arm ${course}: ${count} crossings`);
      });
      if (crossingKind === 'fords') {
        assert.strictEqual(bridges.length, 0);
      } else {
        assert.ok(bridges.length >= 2, `${bridges.length} bridges, ${fords.length} fords`);
      }
    }
  });

  test('every lake and pond stands level with no outlet below its surface', function () {
    this.timeout(180_000);
    let checked = 0;

    for (const given of [
      { archetype: 'lakeBasin', players: 4, width: 450, height: 450, options: { river: { mode: 'set', value: 'none' } } },
      { archetype: 'openSteppe', players: 4, width: 450, height: 450, options: { river: { mode: 'set', value: 'none' } } },
      { archetype: 'highlandPlateaus', players: 4, width: 450, height: 450, options: { river: { mode: 'set', value: 'none' } } },
    ] as const) {
      const { terrain } = buildMap(given);
      const { plan, hydrology, heights } = terrain;
      const { width, height } = plan.grid;
      const lakes = hydrology.terraceWater.lakes;
      const wet = new Uint8Array(width * height);

      const { filled } = measureFlow(heights, width, height, wet);

      lakes.forEach((lake) => {
        const surface = plan.water.levels[lake.layer] - 4;
        const [column, row] = plan.grid.toSample(...lake.centre);

        assert.ok(filled[Math.round(row) * width + Math.round(column)] >= surface - 0.05, `${given.archetype}: pond at ${lake.centre} spills below ${surface}`);
        checked++;
      });
      hydrology.lakeWet.forEach((isWet, at) => {
        if (isWet) {
          const level = plan.water.lakes[0].level;

          assert.ok(filled[at] >= plan.water.levels[level] - 4 - 0.05, `${given.archetype}: lake sample ${at} spills`);
          checked++;
        }
      });
    }
    assert.ok(checked > 0, 'some archetype holds standing water');
  });

  test('streams keep off the castles, their farm room, the farm zones, the ramps and the places the routes join', function () {
    this.timeout(180_000);
    let streams = 0;

    for (const given of [{ archetype: 'lakeBasin', players: 4, width: 450, height: 450 }, { archetype: 'openSteppe', players: 4, width: 450, height: 450 }, { archetype: 'riverValley' }] as const) {
      const { terrain } = buildMap(given);
      const { plan } = terrain;
      const room = getRoomRadius(DEFAULT_PLAN_RULES.castleRadius, DEFAULT_PLAN_RULES.farmRadius);
      const places = plan.routes.routes.flatMap((route) => [route.regions[0], route.regions[route.regions.length - 1]].map((region) => plan.graph.regions[region].centre));

      for (const stream of terrain.streams.streams) {
        streams++;
        for (const { point } of stream.stations) {
          for (const start of plan.anchors.starts) {
            assert.ok(Math.hypot(point[0] - start[0], point[1] - start[1]) >= room - 2 * CELL_SIZE, `${given.archetype}: a stream crosses a farm room`);
          }
          for (const farm of plan.farms) {
            assert.ok(Math.hypot(point[0] - farm.centre[0], point[1] - farm.centre[1]) >= farm.radius, `${given.archetype}: a stream crosses a farm zone`);
          }
          for (const place of places) {
            assert.ok(Math.hypot(point[0] - place[0], point[1] - place[1]) >= 200, `${given.archetype}: a stream crosses a place a route joins`);
          }
          for (const ramp of plan.routes.ramps) {
            assert.ok(Math.hypot(point[0] - ramp.centre[0], point[1] - ramp.centre[1]) >= Math.min(ramp.width, ramp.length) / 2, `${given.archetype}: a stream crosses a ramp`);
          }
        }
      }
    }
    assert.ok(streams > 0, 'some archetype runs streams');
  });

  test('each ribbon lies a unit over its standing body, and lakes carry the shipped shore waves', function () {
    this.timeout(120_000);

    for (const given of [{ archetype: 'riverValley' }, { archetype: 'lakeBasin', players: 4, width: 450, height: 450 }] as const) {
      const { terrain, bytes } = buildMap(given);
      const { water } = terrain.hydrology;

      for (const ribbon of water.ribbons) {
        assert.ok(
          water.standing.some((body) => body.kind !== 'sea' && Math.abs(body.height - (ribbon.height - 1)) <= 1.5),
          `${ribbon.name} at ${ribbon.height} has no body a unit under it`,
        );
      }
      if (given.archetype === 'lakeBasin') {
        const waves = parseMap(bytes).waves ?? [];

        assert.ok(waves.length > 0, 'the lake has shore waves');
        for (const wave of waves) {
          assert.deepStrictEqual(wave.settings, DEFAULT_WAVE.settings);
          assert.strictEqual(wave.waveTexture, DEFAULT_WAVE.waveTexture);
        }
      }
    }
  });

  test('rivers fall into their valley over a waterfall where they leave the mountains', function () {
    this.timeout(120_000);
    const { terrain, survey } = buildMap({ archetype: 'riverValley' });

    assert.ok(terrain.plan.water.gorges.length > 0);
    assert.ok(survey.water.waterfalls >= 1, `${survey.water.waterfalls} waterfalls`);
    assert.ok(terrain.plan.water.courseLevels.some((levels) => new Set(levels).size > 1), 'an arm changes level');
  });
});
