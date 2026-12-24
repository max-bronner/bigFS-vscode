import './provideRetailUsage';
import * as assert from 'assert';
import { findBiomeProfile } from '../../game/mapgen/biomes/biomeProfiles';
import type { ShapedTerrain } from '../../game/mapgen/terrain/shapedTerrain';
import { resolveGroundSets } from '../../game/mapgen/world/groundSets';
import { BIRD_EMITTER, ROLE_COUNTS, drawObjectSets, getShippedObjectSets, type WorldObject } from '../../game/mapgen/world/objectSets';
import { planGroundTypes } from '../../game/mapgen/world/planGroundTypes';
import { populateWorld } from '../../game/mapgen/world/populateWorld';
import { getShaped } from './generatorFixtures';

const BUDGET = { total: 4000, trees: 1000, shrubs: 1800, props: 3500, treeModels: 56, shrubModels: 56, propModels: 84 };

const listNames = (entries: readonly { template: string }[]) => entries.map(({ template }) => template);

suite('Map generator palettes and ambience', () => {
  const offered = getShippedObjectSets(['temperate']);
  const draw = (seed: number) => drawObjectSets(offered, seed).sets[0];

  test('each map draws its own rocks, undergrowth and trees from more than it lays, the most placed on all of them', () => {
    for (const role of ['tree', 'undergrowth', 'rock', 'sound'] as const) {
      const maps = [1, 2, 3, 4, 5, 6].map((seed) => listNames(draw(seed)[role]));
      const staples = listNames(offered.sets[0][role]).slice(0, 2);

      assert.ok(offered.sets[0][role].length > ROLE_COUNTS[role], `${role} offers more`);
      assert.ok(maps.every((names) => names.length === ROLE_COUNTS[role] && new Set(names).size === names.length), role);
      assert.ok(maps.every((names) => staples.every((staple) => names.includes(staple))), `${role} staples`);
      assert.ok(new Set(maps.flat()).size > ROLE_COUNTS[role], `${role} varies`);
    }
    assert.deepStrictEqual(draw(7), draw(7));
  });

  test('a biome is offered no template bound to another land past its most placed, and no water or camp sound', () => {
    const [set] = offered.sets;

    assert.ok(!listNames(set.undergrowth).slice(ROLE_COUNTS.undergrowth).some((name) => /snowy|mirkwood|mordor|hedge/i.test(name)));
    assert.ok(listNames(set.sound).every((name) => !/AmbStream|Water|Ocean|Dog|Village|Camp/i.test(name)));
  });

  let terrain: ShapedTerrain;
  let objects: WorldObject[];

  suiteSetup(function () {
    this.timeout(180_000);
    terrain = getShaped({ players: 2, width: 400, height: 400, seed: 3 }, { biomes: ['temperate'] });
    const plan = planGroundTypes(terrain, resolveGroundSets(terrain.settings.biomes));

    ({ objects } = populateWorld(terrain, plan, getShippedObjectSets(terrain.settings.biomes), BUDGET));
  });

  test('one stream of the home biome sounds over the map', () => {
    const streams = objects.filter((object) => /^AmbStream_/.test(object.template));

    assert.deepStrictEqual(listNames(streams), [findBiomeProfile(terrain.settings.biomes[0])!.stream]);
  });

  test('birds take wing at trees away from the starts', () => {
    const emitters = objects.filter((object) => object.template === BIRD_EMITTER);

    assert.ok(emitters.length >= 2, `${emitters.length} emitters`);
    assert.ok(emitters.every((emitter) => objects.some((tree) => tree.role === 'tree' && Math.hypot(tree.x - emitter.x, tree.y - emitter.y) < 1)));
    assert.ok(emitters.every((emitter) => terrain.graph.anchors.starts.every(([x, y]) => Math.hypot(x - emitter.x, y - emitter.y) >= 599)));
  });
});
