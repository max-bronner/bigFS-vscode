import './provideRetailUsage';
import * as assert from 'assert';
import { isDressedStretch } from '../../game/mapgen/dressedStretches';
import { getStageSeed } from '../../game/mapgen/plan/stageSeeds';
import type { ShapedTerrain } from '../../game/mapgen/terrain/shapedTerrain';
import { dressCliffs } from '../../game/mapgen/world/dressCliffs';
import { PATCH_ROOM, dressMeadows } from '../../game/mapgen/world/dressMeadows';
import { MOUTH_HALF_ANGLE, SITE_RING, dressSites } from '../../game/mapgen/world/dressSites';
import { FLOWERS } from '../../game/mapgen/world/dressingTemplates';
import { resolveGroundSets } from '../../game/mapgen/world/groundSets';
import { getShippedObjectSets, type ResolvedObjectSets, type WorldObject } from '../../game/mapgen/world/objectSets';
import { KEPT_ALL, KEPT_FARM, KEPT_PAD, KEPT_ROUTE, readPlacementGround, type PlacementGround } from '../../game/mapgen/world/placementGround';
import { planGroundTypes } from '../../game/mapgen/world/planGroundTypes';
import { populateWorld } from '../../game/mapgen/world/populateWorld';
import { getShaped } from './generatorFixtures';

const BUDGET = { total: 4000, trees: 1000, shrubs: 1800, props: 3500, treeModels: 56, shrubModels: 56, propModels: 84 };

suite('Map generator open ground', () => {
  let terrain: ShapedTerrain;
  let ground: PlacementGround;
  let objects: ResolvedObjectSets;
  let world: WorldObject[];

  suiteSetup(function () {
    this.timeout(120_000);
    terrain = getShaped({ archetype: 'highlandPlateaus', players: 4, width: 450, height: 450, seed: 2 });
    const plan = planGroundTypes(terrain, resolveGroundSets(terrain.settings.biomes));

    ground = readPlacementGround(terrain, plan);
    objects = getShippedObjectSets(terrain.settings.biomes);
    world = populateWorld(terrain, plan, objects, BUDGET).objects;
  });

  test('key: a broken ring dresses each lair and capturable, bones at the lairs, their mouths, the flags and the farms left free', () => {
    const buildings = world.filter(({ role }) => role === 'creep' || role === 'capture' || role === 'flag');
    const dressing = dressSites(terrain, ground, objects, buildings);
    const sites = buildings.filter(({ role }) => role !== 'flag');
    const near = (site: WorldObject) => dressing.filter(({ x, y }) => Math.hypot(x - site.x, y - site.y) <= SITE_RING[1] + 2);

    assert.ok(sites.filter((site) => near(site).length >= 6).length >= sites.length * 0.7, sites.map((site) => near(site).length).join(' '));
    for (const lair of sites.filter(({ role }) => role === 'creep')) {
      assert.ok(near(lair).some(({ role }) => role === 'bones'), `no bones at ${lair.x}, ${lair.y}`);
    }
    for (const piece of dressing) {
      const cell = ground.getCell([piece.x, piece.y]);

      assert.ok(!(ground.kept[cell] & (KEPT_PAD | KEPT_FARM | KEPT_ROUTE)), `${piece.template} on kept ground`);
      assert.ok(buildings.every(({ x, y }) => Math.hypot(x - piece.x, y - piece.y) >= 55), `${piece.template} crowds a building`);
      for (const site of sites.filter(({ x, y }) => Math.hypot(x - piece.x, y - piece.y) < SITE_RING[0] - 2)) {
        assert.fail(`${piece.template} inside the ring of ${site.template}`);
      }
      assert.ok(
        sites.some((site) => {
          const turn = Math.atan2(piece.y - site.y, piece.x - site.x) - site.angle;

          return Math.hypot(piece.x - site.x, piece.y - site.y) <= SITE_RING[1] + 2 && Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) >= MOUTH_HALF_ANGLE - 0.03;
        }),
        `${piece.template} in a mouth`,
      );
    }
  });

  test('key: meadows of flowers and lone boulders and stumps grow on open ground, off the build sites and away from what stands there', () => {
    const meadows = dressMeadows(terrain, ground, { objects, level: 'medium', placed: [] });

    assert.ok(meadows.filter(({ template }) => FLOWERS.includes(template)).length > 10);
    assert.ok(meadows.some(({ role }) => role === 'rock') && meadows.some(({ role }) => role === 'deadTree'));
    for (const piece of meadows) {
      assert.ok(!(ground.kept[ground.getCell([piece.x, piece.y])] & KEPT_ALL), `${piece.template} on kept ground`);
      assert.ok(ground.starts.every(([x, y]) => Math.hypot(x - piece.x, y - piece.y) >= 500));
    }
    const crowded = world.filter(({ role }) => role !== 'sound');
    const between = dressMeadows(terrain, ground, { objects, level: 'medium', placed: crowded });

    assert.ok(between.every((piece) => crowded.every((other) => Math.hypot(other.x - piece.x, other.y - piece.y) >= PATCH_ROOM - 75)));
  });

  test('key: fallen rock and reeds gather in a few stretches, the rest left bare', () => {
    const seed = getStageSeed(terrain.settings.seed, 'water');
    const shareDressed = (pieces: readonly WorldObject[]) => pieces.filter(({ x, y }) => isDressedStretch([x, y], seed)).length / pieces.length;
    const rocks = dressCliffs(terrain, ground, objects, []).filter(({ role }) => role === 'rock');
    const reeds = world.filter(({ role }) => role === 'reed');

    assert.ok(rocks.length >= 20 && reeds.length >= 5, `${rocks.length} rocks, ${reeds.length} reeds`);
    assert.ok(shareDressed(rocks) > 0.6, `${shareDressed(rocks)} of the rocks`);
    assert.ok(shareDressed(reeds) > 0.8, `${shareDressed(reeds)} of the reeds`);
  });
});
