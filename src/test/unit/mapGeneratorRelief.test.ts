import * as assert from 'assert';
import { findStandingCell, labelRegions } from '../../formats/map/mapCheck';
import { isPassable } from '../../formats/map/mapGround';
import type { GenerationSettings } from '../../game/mapgen/generationSettings';
import { measureChamfer } from '../../game/mapgen/plan/planGrid';
import { findInnerBarriers, type GeneratedTerrain } from '../../game/mapgen/terrain/generateTerrain';
import { getPlan, getTerrain } from './generatorFixtures';

const listCutRegions = (terrain: GeneratedTerrain): string[] => {
  const { plan, shaped } = terrain;
  const { walked } = shaped;
  const { width, height } = plan.grid;
  const labels = labelRegions(walked);
  const homes = new Set(plan.anchors.starts.map((start) => labels[findStandingCell(walked, ...start)]));
  const reached = new Set<number>();

  if (homes.size !== 1) {
    return ['the starts reach each other'];
  }
  const [home] = homes;

  for (let row = 0; row < height - 1; row++) {
    for (let column = 0; column < width - 1; column++) {
      const cell = row * walked.columns + column;

      if (isPassable(walked, cell) && labels[cell] === home) {
        reached.add(plan.graph.labels[row * width + column]);
      }
    }
  }
  return plan.graph.regions
    .map((_, region) => region)
    .filter((region) => ['contested', 'expansion'].includes(plan.roles.roles[region]) && !reached.has(region))
    .map((region) => `${plan.roles.roles[region]} region ${region} on layer ${plan.layers.layers[region]}`);
};

suite('Map generator relief and reach', () => {
  test('key: highland plateaus of two players, seed 2, reach their contested lowland, which once stood two layers below a narrow rim no ramp landed on', function () {
    this.timeout(120_000);
    const terrain = getTerrain({ archetype: 'highlandPlateaus', players: 2, seed: 2 });

    assert.deepStrictEqual(listCutRegions(terrain), []);
    assert.deepStrictEqual(terrain.validation.failures, []);
  });

  test('every start reaches every contested and expansion region on a few seeds of each archetype', function () {
    this.timeout(300_000);
    const runs: Partial<GenerationSettings>[] = (['riverValley', 'highlandPlateaus', 'lakeBasin', 'openSteppe'] as const).flatMap((archetype) => [
      ...[1, 2, 3].map((seed) => ({ archetype, players: 2, seed })),
      { archetype, players: 4, width: 450, height: 450, seed: 1 },
    ]);

    for (const given of runs) {
      assert.deepStrictEqual(listCutRegions(getTerrain(given)), [], JSON.stringify(given));
    }
  });

  test('key: no rim on highland plateaus falls more than one layer between two walkable regions', function () {
    this.timeout(60_000);

    for (const players of [2, 4]) {
      for (const seed of [1, 2, 3, 4, 5, 6]) {
        const plan = getPlan({ archetype: 'highlandPlateaus', players, seed, ...(players > 2 ? { width: 450, height: 450 } : {}) });
        const isWalkable = (region: number) => plan.roles.roles[region] !== 'wild' && plan.roles.roles[region] !== 'water';

        plan.graph.regions.forEach((region, at) => {
          for (const other of region.neighbours.filter((next) => isWalkable(at) && isWalkable(next))) {
            const fall = Math.abs(plan.layers.layers[at] - plan.layers.layers[other]);

            assert.ok(fall <= 1, `${players} players, seed ${seed}: regions ${at} and ${other} stand ${fall} layers apart`);
          }
        });
      }
    }
  });

  test('key: a steppe mesa is no polygon of its region: its top\'s rim stands at varied depths into the region and the flat ground round it is walkable', function () {
    this.timeout(120_000);
    const terrain = getTerrain({ archetype: 'openSteppe', players: 4, width: 450, height: 450, seed: 2 });
    const { plan, sculpted, heights } = terrain;
    const { width, height } = plan.grid;
    const clusters = findInnerBarriers(plan.terraces.wild, plan.grid);
    const depth = measureChamfer(clusters, width, height, 0);
    const seen = new Uint8Array(clusters.length);
    const spreads: number[] = [];
    let walkable = 0;

    for (let first = 0; first < clusters.length; first++) {
      if (!clusters[first] || seen[first]) {
        continue;
      }
      const cluster = [first];

      seen[first] = 1;
      for (let index = 0; index < cluster.length; index++) {
        for (const next of [cluster[index] + 1, cluster[index] - 1, cluster[index] + width, cluster[index] - width]) {
          if (clusters[next] && !seen[next]) {
            seen[next] = 1;
            cluster.push(next);
          }
        }
      }
      const rise = (at: number) => heights[at] - sculpted.heights[at];
      const most = Math.max(...cluster.map(rise));
      const isTop = (at: number) => clusters[at] === 1 && rise(at) > 0.6 * most;
      const rim = cluster.filter((at) => isTop(at) && [at + 1, at - 1, at + width, at - width].some((next) => !isTop(next))).map((at) => depth[at]);
      const mean = rim.reduce((sum, value) => sum + value, 0) / rim.length;

      spreads.push(Math.sqrt(rim.reduce((sum, value) => sum + (value - mean) ** 2, 0) / rim.length));
      walkable += cluster.filter((at) => !sculpted.wild[at]).length;
    }
    spreads.sort((a, b) => a - b);
    assert.ok(spreads.length >= 2, `${spreads.length} mesas`);
    assert.ok(spreads[Math.floor(spreads.length / 2)] >= 2, `the median mesa's rim varies by ${spreads[Math.floor(spreads.length / 2)].toFixed(1)} samples in depth`);
    assert.ok(walkable > 0, 'no mesa gives the flat ground round it back');
  });
});
