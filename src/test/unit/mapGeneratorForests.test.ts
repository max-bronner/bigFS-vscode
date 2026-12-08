import './provideRetailUsage';
import * as assert from 'assert';
import type { ShapedTerrain } from '../../game/mapgen/terrain/shapedTerrain';
import { resolveGroundSets } from '../../game/mapgen/world/groundSets';
import { getShippedFacts, getShippedObjectSets, resolveObjectSets, type WorldObject } from '../../game/mapgen/world/objectSets';
import { KEPT_FARM, KEPT_FORD, KEPT_PAD, KEPT_RAMP, KEPT_ROUTE, readPlacementGround, type PlacementGround } from '../../game/mapgen/world/placementGround';
import { WOOD_FAIRNESS, WOOD_REACH, planForests } from '../../game/mapgen/world/planForests';
import { planGroundTypes } from '../../game/mapgen/world/planGroundTypes';
import { measureWood } from '../../game/mapsurvey/measureWood';
import type { GenerationSettings } from '../../game/mapgen/generationSettings';
import type { TerrainOptions } from '../../game/mapgen/terrain/generateTerrain';
import { getTerrain } from './generatorFixtures';

const prepare = (given: Partial<GenerationSettings>, options?: TerrainOptions): { terrain: ShapedTerrain; ground: PlacementGround } => {
  const terrain = getTerrain(given, options).shaped;

  return { terrain, ground: readPlacementGround(terrain, planGroundTypes(terrain, resolveGroundSets(terrain.settings.biomes))) };
};

const plant = ({ terrain, ground }: { terrain: ShapedTerrain; ground: PlacementGround }, isEqualised = true) =>
  planForests(ground, terrain.graph.anchors, terrain.settings, { sets: getShippedObjectSets(terrain.settings.biomes).sets, maxTrees: 900, maxShrubs: 1400, isEqualised });

const treePoints = (objects: readonly WorldObject[]) => objects.filter((object) => object.isHarvestable).map((object): [number, number] => [object.x, object.y]);

suite('Map generator forests', () => {
  let ring: { terrain: ShapedTerrain; ground: PlacementGround };
  let free: { terrain: ShapedTerrain; ground: PlacementGround };

  suiteSetup(function () {
    this.timeout(120_000);
    ring = prepare({ players: 4, width: 450, height: 450, seed: 2 });
    free = prepare({ players: 6, width: 450, height: 450, symmetry: 'none', seed: 1 }, { candidate: 0 });
  });

  test('a symmetric map gives every start the same wood, about the shipped maps\' 62 within 1,000 and next to none within 400', () => {
    const forests = plant(ring);
    const wood = measureWood(treePoints(forests.objects), ring.terrain.graph.anchors.starts);

    assert.strictEqual(new Set(wood.perStart.map((counts) => counts[2])).size, 1, JSON.stringify(wood.perStart));
    assert.ok(wood.perStart.every(([near, , far]) => near <= 5 && far >= 45 && far <= 90), JSON.stringify(wood.perStart));
    assert.ok(wood.nearestMedian >= 30 && wood.nearestMedian <= 60, `nearest neighbour ${wood.nearestMedian}`);
    assert.ok(wood.largestGrove >= 10, `largest grove ${wood.largestGrove}`);
  });

  test('no tree stands on a pad, a farm zone, a ramp, a ford or a route, and undergrowth grows at about twice the trees', () => {
    const { objects } = plant(ring);
    const trees = objects.filter((object) => object.role === 'tree' || object.role === 'deadTree');
    const blocked = KEPT_PAD | KEPT_FARM | KEPT_RAMP | KEPT_FORD | KEPT_ROUTE;

    assert.ok(trees.length > 100);
    for (const tree of trees) {
      const cell = ring.ground.getCell([tree.x, tree.y]);

      assert.ok(cell >= 0 && !(ring.ground.kept[cell] & blocked), `tree at ${tree.x},${tree.y} on kept ground ${ring.ground.kept[cell]}`);
    }
    const shrubs = objects.filter((object) => object.role === 'undergrowth').length;

    assert.ok(shrubs >= trees.length * 1.2 && shrubs <= trees.length * 3, `${shrubs} shrubs for ${trees.length} trees`);
  });

  test('a map with no symmetry evens out its starts\' wood within a tenth; with the evening off it is uneven', () => {
    const evened = plant(free);
    const uneven = plant(free, false);
    const ratio = (wood: number[]) => Math.max(...wood) / Math.min(...wood);

    assert.ok(ratio(evened.wood) <= WOOD_FAIRNESS, `evened ${evened.wood.join('/')}`);
    assert.ok(ratio(uneven.wood) > WOOD_FAIRNESS, `not evened ${uneven.wood.join('/')}`);
  });

  test('only harvestable trees count as wood', () => {
    const sets = resolveObjectSets(free.terrain.settings.biomes, (template) => ({ ...getShippedFacts(template)!, isHarvestable: false })).sets;
    const forests = planForests(free.ground, free.terrain.graph.anchors, free.terrain.settings, { sets, maxTrees: 900, maxShrubs: 1400 });

    assert.ok(forests.objects.some((object) => object.role === 'tree'));
    assert.ok(forests.wood.every((count) => count === 0), forests.wood.join('/'));
  });

  test('the wood is counted within the reach the survey counts it in', () => {
    const forests = plant(free);
    const wood = measureWood(treePoints(forests.objects), free.terrain.graph.anchors.starts);

    assert.strictEqual(WOOD_REACH, 1000);
    assert.deepStrictEqual(forests.wood, wood.perStart.map((counts) => counts[2]));
  });
});
