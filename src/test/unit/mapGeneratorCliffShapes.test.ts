import './provideRetailUsage';
import * as assert from 'assert';
import type { WorldPoint } from '../../game/mapgen/layoutAnchors';
import { createPlanGrid } from '../../game/mapgen/plan/planGrid';
import type { MapPlan } from '../../game/mapgen/plan/planMap';
import type { CarvedRibbon } from '../../game/mapgen/terrain/carveWater';
import { holdToShore } from '../../game/mapgen/terrain/floodSea';
import { shapeFalls } from '../../game/mapgen/terrain/shapeFalls';
import { resolveGroundSets } from '../../game/mapgen/world/groundSets';
import { getShippedObjectSets } from '../../game/mapgen/world/objectSets';
import { readPlacementGround } from '../../game/mapgen/world/placementGround';
import { planGroundTypes } from '../../game/mapgen/world/planGroundTypes';
import { populateWorld } from '../../game/mapgen/world/populateWorld';
import { dressCliffs } from '../../game/mapgen/world/dressCliffs';
import { LEANING_TREE, MASSIVE_TREES } from '../../game/mapgen/world/sceneKits';
import { getShaped, getTerrain } from './generatorFixtures';

const BUDGET = { total: 4000, trees: 1000, shrubs: 1800, props: 3500, treeModels: 56, shrubModels: 56, propModels: 84 };

suite('Map generator cliff shapes', () => {
  test('key: the water over a cliff coast keeps its level to the shore rather than running a slot inland', () => {
    const grid = createPlanGrid(80, 20, 0);
    const shore = Uint8Array.from({ length: 80 * 20 }, (_, at) => (at % 80 >= 40 ? 1 : 0));
    const points = Array.from({ length: 13 }, (_, at): WorldPoint => [at * 40, 100]);
    const dropped = () => [1, 1, ...Array.from({ length: 11 }, () => 0)];
    const cliffs = dropped();
    const beaches = dropped();

    holdToShore(cliffs, points, shore, { grid, settings: { coast: 'cliffs' } } as unknown as MapPlan);
    holdToShore(beaches, points, shore, { grid, settings: { coast: 'beaches' } } as unknown as MapPlan);
    assert.deepStrictEqual(cliffs, [1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0]);
    assert.deepStrictEqual(beaches, dropped());
  });

  test('key: a fall wears a notch into its rim, its lip behind the rim beside it and widening below', () => {
    const grid = createPlanGrid(100, 80, 0);
    const heights = Float32Array.from({ length: 100 * 80 }, (_, at) => {
      const [x, y] = grid.toWorld(at % 100, Math.floor(at / 100));

      return x >= (y > 430 ? 440 : 500) ? -10 : Math.abs(y - 400) <= 20 ? 90 : 101;
    });
    const at = ([x, y]: WorldPoint) => heights[Math.round(y / 10) * 100 + Math.round(x / 10)];
    const station = (x: number) => ({ point: [x, 400] as WorldPoint, halfWidth: 20 }) as never;
    const ribbon: CarvedRibbon = { name: 'river1', kind: 'river', isFord: false, height: 100, lines: Array.from({ length: 10 }, (_, line) => ({ a: [100 + line * 43, 420], b: [100 + line * 43, 380] })) };
    const [fall] = shapeFalls({ grid, heights, falls: [{ kind: 'river', upper: station(470), lower: station(510), surfaces: { upper: 100, lower: 0 } }], ribbons: [ribbon], standing: [], seed: 4 });
    const [lip] = fall.tiers[0].lip;

    assert.ok(lip < 432, `the lip at ${lip} stands out past the rim at 440`);
    assert.ok(at([lip - 20, 370]) > 90);
    assert.ok(at([lip + 10, 360]) > 50, `${at([lip + 10, 360])}`);
    const further = Array.from({ length: 6 }, (_, step) => at([lip + 40 + step * 10, 370]));

    assert.ok(Math.min(...further) < 50, `${further}`);
  });

  test('key: a stream falls into a cliff coast\'s sea at its rim, open water beside its foot', function () {
    this.timeout(120_000);
    const terrain = getTerrain({ archetype: 'coastAndIsles', width: 450, height: 450, seed: 8 });
    const sea = terrain.hydrology.water.standing.find(({ kind }) => kind === 'sea')!;
    const falls = terrain.hydrology.falls.filter(({ surfaces }) => Math.abs(surfaces.lower - sea.height) < 1);
    const groundAt = (x: number, y: number) => {
      const [column, row] = terrain.plan.grid.toSample(x, y).map(Math.round);

      return terrain.heights[row * terrain.plan.grid.width + column];
    };

    assert.ok(falls.length, 'no fall into the sea');
    for (const { flow, tiers } of falls) {
      const [x, y] = tiers[tiers.length - 1].lip;
      const dry = [40, 80, 120, 160, 200, 260, 320, 400].filter((out) => groundAt(x + flow[0] * out, y + flow[1] * out) >= sea.height);

      assert.deepStrictEqual(dry, [], `the fall at ${Math.round(x)}, ${Math.round(y)} ends up an inlet`);
    }
  });

  test('key: a stream\'s bed above the sea ends with the cliff rather than standing out over the water as a block', function () {
    this.timeout(120_000);
    const terrain = getTerrain({ archetype: 'coastAndIsles', width: 450, height: 450, seed: 8 });
    const [column, row] = terrain.plan.grid.toSample(710, 2690).map(Math.round);
    const sea = terrain.hydrology.water.standing.find(({ kind }) => kind === 'sea')!;

    assert.ok(terrain.heights[row * terrain.plan.grid.width + column] < sea.height, `rock ${terrain.heights[row * terrain.plan.grid.width + column]} high off the coast`);
  });

  test('key: the trees at a cliff\'s edge are the small leaning one, its crown out over the drop, and no massive tree stands there', function () {
    this.timeout(180_000);
    const terrain = getShaped({ archetype: 'coastAndIsles', width: 450, height: 450, seed: 8 }, { biomes: ['mirkwood'] });
    const plan = planGroundTypes(terrain, resolveGroundSets(terrain.settings.biomes));
    const objects = getShippedObjectSets(terrain.settings.biomes);
    const heightAt = (x: number, y: number) => terrain.ground.getHeight(x, y);
    const trees = dressCliffs(terrain, readPlacementGround(terrain, plan), objects, []).filter(({ role }) => role === 'tree');
    const over = trees.filter(({ x, y, angle }) => heightAt(x + Math.cos(angle + LEANING_TREE.lean) * 45, y + Math.sin(angle + LEANING_TREE.lean) * 45) < heightAt(x, y) - 15);

    assert.ok(trees.length >= 15, `${trees.length} trees`);
    assert.deepStrictEqual([...new Set(trees.map(({ template }) => template))], [LEANING_TREE.template]);
    assert.ok(over.length > trees.length * 0.85, `${over.length} of ${trees.length} lean over the drop`);

    const massive = populateWorld(terrain, plan, objects, BUDGET).objects.filter(({ template }) => MASSIVE_TREES.test(template));
    const atEdge = massive.filter(({ x, y }) => Array.from({ length: 8 }, (_, at) => (at * Math.PI) / 4).some((angle) => heightAt(x, y) - heightAt(x + Math.cos(angle) * 90, y + Math.sin(angle) * 90) > 30));

    assert.ok(massive.length > 0, 'no massive tree on the map at all');
    assert.deepStrictEqual(atEdge.map(({ template, x, y }) => `${template} at ${x}, ${y}`), []);
  });
});
