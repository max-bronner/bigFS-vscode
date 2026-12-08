import './provideRetailUsage';
import * as assert from 'assert';
import type { ShapedTerrain } from '../../game/mapgen/terrain/shapedTerrain';
import { GROUND_SET_IDS, resolveGroundSets } from '../../game/mapgen/world/groundSets';
import { SET_ROLES, SHARED_OBJECTS, getShippedObjectSets, listObjectTemplates, type WorldObject } from '../../game/mapgen/world/objectSets';
import { KEPT_PAD, readPlacementGround, type PlacementGround } from '../../game/mapgen/world/placementGround';
import { planDetails } from '../../game/mapgen/world/planDetails';
import { planGroundTypes } from '../../game/mapgen/world/planGroundTypes';
import { populateWorld } from '../../game/mapgen/world/populateWorld';
import type { DetailLevel } from '../../game/mapgen/terrain/terrainPlanSettings';
import { getPlan, getShaped } from './generatorFixtures';

const BUDGET = { total: 4000, trees: 1000, shrubs: 1800, props: 3500, treeModels: 56, shrubModels: 56, propModels: 84 };

suite('Map generator details', () => {
  let terrain: ShapedTerrain;
  let ground: PlacementGround;
  const dress = (level: DetailLevel) => planDetails(terrain, ground, { objects: getShippedObjectSets(terrain.settings.biomes), level, hasSites: true, maxShrubs: 400 });
  let medium: WorldObject[];

  suiteSetup(function () {
    this.timeout(120_000);
    terrain = getShaped({ players: 4, width: 450, height: 450, seed: 2 });
    ground = readPlacementGround(terrain, planGroundTypes(terrain, resolveGroundSets(terrain.settings.biomes)));
    medium = dress('medium');
  });

  test('every template the sets name is listed for the host to look up, the shared ones included', () => {
    const listed = new Set(listObjectTemplates());

    const shipped = getShippedObjectSets(GROUND_SET_IDS);

    for (const set of shipped.sets) {
      for (const role of SET_ROLES) {
        assert.ok(set[role].every(({ template }) => listed.has(template)), role);
      }
    }
    assert.deepStrictEqual(Object.keys(shipped.shared).sort(), [...SHARED_OBJECTS].sort());
    assert.ok(Object.values(shipped.shared).every((name) => listed.has(name!.template)));
  });

  test('each capturable stands with its flag 70 to 180 units off; lairs at most 12, flags 2 to 15', () => {
    const captures = medium.filter((object) => object.role === 'capture');
    const flags = medium.filter((object) => object.role === 'flag');
    const lairs = medium.filter((object) => object.role === 'creep');

    assert.strictEqual(captures.length, flags.length);
    assert.ok(flags.length >= 2 && flags.length <= 15, `${flags.length} flags`);
    assert.ok(lairs.length <= 12);
    for (const capture of captures) {
      assert.ok(flags.some((flag) => Math.hypot(flag.x - capture.x, flag.y - capture.y) >= 70 && Math.hypot(flag.x - capture.x, flag.y - capture.y) <= 180));
      assert.strictEqual(capture.owner, 'PlyrNeutral/teamPlyrNeutral');
    }
    assert.ok(lairs.every((lair) => lair.owner === 'PlyrCreeps/teamPlyrCreeps'));
  });

  test('every farm zone holds the AI\'s farm marker', () => {
    const markers = medium.filter((object) => object.role === 'farmMarker');

    assert.strictEqual(markers.length, terrain.graph.farms.length);
    for (const farm of terrain.graph.farms) {
      assert.ok(markers.some((marker) => Math.hypot(marker.x - farm.centre[0], marker.y - farm.centre[1]) < 1));
    }
  });

  test('rocks lie in clusters, none on a start\'s pad', () => {
    const rocks = medium.filter((object) => object.role === 'rock');

    assert.ok(rocks.length >= 5);
    assert.ok(rocks.filter((rock) => rocks.some((other) => other !== rock && Math.hypot(other.x - rock.x, other.y - rock.y) <= 50)).length >= rocks.length * 0.8);
    assert.ok(medium.every((object) => object.role === 'farmMarker' || !(ground.kept[ground.getCell([object.x, object.y])] & KEPT_PAD)));
  });

  test('the detail level sets how much is laid, and the water has its life and reeds', () => {
    const low = dress('low');
    const high = dress('high');
    const count = (objects: readonly WorldObject[], ...roles: WorldObject['role'][]) => objects.filter((object) => roles.includes(object.role)).length;

    assert.ok(count(low, 'rock', 'reed', 'ruin', 'sound', 'critter') < count(high, 'rock', 'reed', 'ruin', 'sound', 'critter'));
    assert.ok(count(medium, 'waterLife') > 0 && count(medium, 'reed') > 0);
  });

  test('a generated map of two players and one of four hold capturables with their flags at the expansions and the centre, and lairs at the creep sites', function () {
    this.timeout(120_000);

    for (const given of [{ archetype: 'riverValley', players: 2, seed: 1 }, { archetype: 'highlandPlateaus', players: 4, width: 450, height: 450, seed: 1 }] as const) {
      const shaped = getShaped(given);
      const objects = populateWorld(shaped, planGroundTypes(shaped, resolveGroundSets(shaped.settings.biomes)), getShippedObjectSets(shaped.settings.biomes), BUDGET).objects;
      const standsAt = (object: WorldObject, kinds: readonly string[]) => shaped.graph.places.some((place) => kinds.includes(place.kind) && Math.hypot(place.point[0] - object.x, place.point[1] - object.y) < 1);
      const captures = objects.filter((object) => object.role === 'capture');
      const lairs = objects.filter((object) => object.role === 'creep');

      assert.ok(captures.length >= 2, `${given.archetype}: ${captures.length} capturables`);
      assert.strictEqual(objects.filter((object) => object.role === 'flag').length, captures.length, given.archetype);
      assert.ok(lairs.length >= 1, `${given.archetype}: ${lairs.length} lairs`);
      assert.ok(captures.some((capture) => standsAt(capture, ['expansion', 'centre'])), `${given.archetype}: a capturable at an expansion or the centre`);
      assert.ok(lairs.every((lair) => standsAt(lair, ['creep'])), `${given.archetype}: each lair at a creep site`);
    }
  });

  test('the plan of a natural world holds no site', () => {
    assert.deepStrictEqual(getPlan({ players: 0 }).sites, []);
  });

  test('no lair nor capturable stands on a map of fewer than two players, who would own them', function () {
    this.timeout(60_000);
    const lone = getShaped({ players: 1 });
    const plan = planGroundTypes(lone, resolveGroundSets(lone.settings.biomes));
    const world = populateWorld(lone, plan, getShippedObjectSets(lone.settings.biomes), BUDGET);

    assert.ok(!world.objects.some((object) => object.role === 'creep' || object.role === 'capture' || object.role === 'flag' || object.role === 'farmMarker'));
    assert.ok(world.counts.trees > 0 && world.counts.trees <= BUDGET.trees);
  });
});
