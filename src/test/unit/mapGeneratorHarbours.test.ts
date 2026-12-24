import './provideRetailUsage';
import * as assert from 'assert';
import { findStandingCell } from '../../formats/map/mapCheck';
import type { GenerationSettings } from '../../game/mapgen/generationSettings';
import type { ShapedTerrain } from '../../game/mapgen/terrain/shapedTerrain';
import { measureWalks, toWalkNode } from '../../game/mapgen/terrain/validateTerrain';
import { resolveGroundSets } from '../../game/mapgen/world/groundSets';
import { getShippedObjectSets, type WorldObject } from '../../game/mapgen/world/objectSets';
import { readPlacementGround } from '../../game/mapgen/world/placementGround';
import { planGroundTypes } from '../../game/mapgen/world/planGroundTypes';
import { HARBOUR_FOOTPRINT, measureShipWater, OCEAN_SHARE, SHIP_DEPTH } from '../../game/mapgen/world/planHarbours';
import { populateWorld } from '../../game/mapgen/world/populateWorld';
import { getShaped } from './generatorFixtures';

const BUDGET = { total: 4000, trees: 1000, shrubs: 1800, props: 3500, treeModels: 56, shrubModels: 56, propModels: 84 };

const dressCoast = (seed: number, sea: 'wide' | 'narrow', given: Partial<GenerationSettings> = {}) => {
  const terrain = getShaped({
    archetype: 'coastAndIsles',
    players: 2,
    width: 400,
    height: 400,
    layout: 'free',
    symmetry: 'none',
    seed,
    options: { sea: { mode: 'set', value: sea }, river: { mode: 'set', value: 'none' }, lake: { mode: 'set', value: false } },
    ...given,
  });
  const plan = planGroundTypes(terrain, resolveGroundSets(terrain.settings.biomes));
  const water = measureShipWater(terrain, readPlacementGround(terrain, plan));
  const { objects } = populateWorld(terrain, plan, getShippedObjectSets(terrain.settings.biomes), BUDGET);

  return {
    terrain,
    ground: readPlacementGround(terrain, plan),
    water,
    harbours: objects.filter(({ template }) => template === 'ShipWright'),
    flags: objects.filter(({ role }) => role === 'flag'),
  };
};

const isReached = ({ walked, graph }: ShapedTerrain, { x, y }: WorldObject) => {
  const node = toWalkNode(walked, walked.getCell(x, y));
  const columns = Math.ceil(walked.columns / 2);

  return graph.anchors.starts.every(([sx, sy]) => {
    const walk = measureWalks(walked, findStandingCell(walked, sx, sy));

    return [0, -1, 1, -columns, columns].some((step) => Number.isFinite(walk[node + step]));
  });
};

suite('Map generator harbours', function () {
  this.timeout(240_000);

  test('key: on a wide sea each player\'s harbour stands half in the water and half on land, deep water before it, its flag walked to', () => {
    for (const seed of [1, 2]) {
      const { terrain, ground, water, harbours, flags } = dressCoast(seed, 'wide');

      assert.ok(water!.share >= OCEAN_SHARE, `${water!.share}`);
      assert.strictEqual(harbours.length, 2, `seed ${seed}`);
      for (const harbour of harbours) {
        const at = (u: number, v: number): [number, number] => [
          harbour.x + u * Math.cos(harbour.angle) - v * Math.sin(harbour.angle),
          harbour.y + u * Math.sin(harbour.angle) + v * Math.cos(harbour.angle),
        ];
        const surface = water!.surfaces[ground.getCell(at(200, 0))];
        const depth = (point: [number, number]) => surface - terrain.ground.getHeight(...point);
        const samples: number[] = [];

        for (let u = HARBOUR_FOOTPRINT.back; u <= HARBOUR_FOOTPRINT.front; u += 8) {
          for (let v = -HARBOUR_FOOTPRINT.side; v <= HARBOUR_FOOTPRINT.side; v += 9) {
            samples.push(depth(at(u, v)));
          }
        }
        const wet = samples.filter((each) => each > 0).length / samples.length;

        assert.ok(wet >= 0.5 && wet <= 0.92, `${wet} of the ground at ${harbour.x}, ${harbour.y} in the water`);
        assert.ok(depth(at(HARBOUR_FOOTPRINT.back, 0)) <= 0, 'its back on land');
        assert.ok([140, 200, 250].every((u) => depth(at(u, 0)) >= SHIP_DEPTH), 'ships float before it');

        const flag = [...flags].sort((a, b) => Math.hypot(a.x - harbour.x, a.y - harbour.y) - Math.hypot(b.x - harbour.x, b.y - harbour.y))[0];

        assert.ok(Math.hypot(flag.x - harbour.x, flag.y - harbour.y) <= 305);
        assert.ok(!ground.wet[ground.getCell([flag.x, flag.y])] && isReached(terrain, flag), `the flag at ${flag.x}, ${flag.y} is walked to`);
      }
    }
  });

  test('key: none on a map under a quarter water, however open its sea, nor on a sea too shallow for a ship fight', () => {
    const large = dressCoast(1, 'wide', { width: 550, height: 550 });

    assert.ok(large.water!.open >= 15_000 && large.water!.share < OCEAN_SHARE, `${large.water!.share}, ${large.water!.open}`);
    assert.strictEqual(large.harbours.length, 0);

    const narrow = dressCoast(1, 'narrow');

    assert.ok(narrow.water!.share >= OCEAN_SHARE, `${narrow.water!.share}`);
    assert.strictEqual(narrow.harbours.length, 0);
  });
});
