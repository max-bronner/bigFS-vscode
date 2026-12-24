import './provideRetailUsage';
import * as assert from 'assert';
import type { ShapedTerrain } from '../../game/mapgen/terrain/shapedTerrain';
import { resolveGroundSets } from '../../game/mapgen/world/groundSets';
import { getShippedFacts, resolveObjectSets, type TemplateFacts, type WorldObject } from '../../game/mapgen/world/objectSets';
import { KEPT_ALL, KEPT_SITE, readPlacementGround, type PlacementGround } from '../../game/mapgen/world/placementGround';
import { planGroundTypes } from '../../game/mapgen/world/planGroundTypes';
import { populateWorld } from '../../game/mapgen/world/populateWorld';
import { BATTLE_REMAINS, FISHING_KIT, LUMBER_KIT } from '../../game/mapgen/world/sceneKits';
import { getShaped } from './generatorFixtures';

const BUDGET = { total: 4000, trees: 1000, shrubs: 1800, props: 3500, treeModels: 56, shrubModels: 56, propModels: 84 };

const added: ReadonlySet<string> = new Set([...Object.values(BATTLE_REMAINS), ...Object.values(FISHING_KIT), ...Object.values(LUMBER_KIT)].flat());

const facts: TemplateFacts = (template) => getShippedFacts(template) ?? (added.has(template) ? { buffer: 'prop', model: template, isHarvestable: false } : undefined);

interface Dressed {
  terrain: ShapedTerrain;
  ground: PlacementGround;
  objects: WorldObject[];
}

const dress = (terrain: ShapedTerrain): Dressed => {
  const plan = planGroundTypes(terrain, resolveGroundSets(terrain.settings.biomes));
  const { objects } = populateWorld(terrain, plan, resolveObjectSets(terrain.settings.biomes, facts), BUDGET);

  return { terrain, ground: readPlacementGround(terrain, plan), objects };
};

const furnish = (terrain: ShapedTerrain, seeds: number) => Array.from({ length: seeds }, (_, seed) => dress({ ...terrain, settings: { ...terrain.settings, seed: 100 + seed } }));

const isOf = (list: readonly string[]) => ({ template }: WorldObject) => list.includes(template);

suite('Map generator landings, lumber camps and battles', function () {
  this.timeout(240_000);

  let lake: Dressed[];
  let forest: Dressed[];

  suiteSetup(() => {
    lake = furnish(getShaped({ archetype: 'lakeBasin', players: 4, width: 450, height: 450, seed: 2 }), 6);
    forest = furnish(getShaped({ archetype: 'forestRealm', players: 4, width: 450, height: 450, seed: 2 }), 6);
  });

  test('key: a landing lies on a lake\'s shore: nets on the beach, boats afloat at the water\'s surface', () => {
    const landed = lake.filter(({ objects }) => objects.some(isOf(FISHING_KIT.nets)));

    assert.ok(landed.length, 'some seed lays a landing');
    for (const { terrain, ground, objects } of landed) {
      const pieces = objects.filter(({ role }) => role === 'fishing');
      const boats = pieces.filter(isOf([...FISHING_KIT.rowboats, ...FISHING_KIT.sailboats]));
      const surfaces = terrain.water.standing.map(({ height }) => height);

      assert.ok(boats.some(({ z }) => z), 'a boat afloat');
      for (const piece of pieces) {
        if (piece.z) {
          const level = terrain.ground.getHeight(piece.x, piece.y) + piece.z;

          assert.ok(surfaces.some((surface) => Math.abs(surface - level) <= 2), `${piece.template} at ${level}`);
        } else {
          assert.ok(!ground.wet[ground.getCell([piece.x, piece.y])], `${piece.template} in the water`);
        }
      }
      assert.ok(boats.filter(isOf(FISHING_KIT.sailboats)).every(({ z }) => z), 'no sailboat aground');
    }
  });

  test('key: a lumber camp stands at a wood\'s edge, off the ways, with timber and stumps', () => {
    const camped = forest.filter(({ objects }) => objects.some(isOf(LUMBER_KIT.piles)));

    assert.ok(camped.length, 'some seed lays a camp');
    for (const { ground, objects } of camped) {
      const trees = objects.filter(({ role }) => role === 'tree');
      const pieces = objects.filter(({ role }) => role === 'lumber');

      assert.ok(pieces.some(isOf(LUMBER_KIT.stumps)));
      for (const piece of pieces) {
        assert.ok(!(ground.kept[ground.getCell([piece.x, piece.y])] & (KEPT_ALL & ~KEPT_SITE)), `${piece.template} on kept ground`);
        assert.ok(trees.some(({ x, y }) => Math.hypot(x - piece.x, y - piece.y) < 320), `${piece.template} far from any wood`);
      }
    }
  });

  test('key: a battle\'s dead lie by the barricades they fell behind', () => {
    const fought = [...lake, ...forest].filter(({ objects }) => objects.some(isOf(BATTLE_REMAINS.dead)));

    assert.ok(fought.length, 'some seed lays a battle');
    for (const { objects } of fought) {
      const barricades = objects.filter(isOf(BATTLE_REMAINS.barricades));

      assert.ok(objects.filter(isOf(BATTLE_REMAINS.dead)).every((dead) => barricades.some(({ x, y }) => Math.hypot(x - dead.x, y - dead.y) < 170)));
    }
  });
});
