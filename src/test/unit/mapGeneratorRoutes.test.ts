import './provideRetailUsage';
import * as assert from 'assert';
import { ARCHETYPES } from '../../game/mapgen/archetypes/listArchetypes';
import { readGenerationSettings, resolveSettings } from '../../game/mapgen/generationSettings';
import { getSegmentDistance } from '../../core/getSegmentDistance';
import { listRoutePoints } from '../../game/mapgen/plan/planLayoutGraph';
import { createPlanGrid } from '../../game/mapgen/plan/planGrid';
import type { ShapedTerrain } from '../../game/mapgen/terrain/shapedTerrain';
import { resolveGroundSets } from '../../game/mapgen/world/groundSets';
import { GROUND_PARTS, planGroundTypes } from '../../game/mapgen/world/planGroundTypes';
import { getShaped } from './generatorFixtures';

const countTrailCells = (terrain: ShapedTerrain): number => {
  const { width, height, border } = terrain.settings;
  const grid = createPlanGrid(width, height, border);
  const { parts } = planGroundTypes(terrain, resolveGroundSets(terrain.settings.biomes));
  const path = GROUND_PARTS.indexOf('path');
  const segments = terrain.graph.routes.flatMap((route) => {
    const points = listRoutePoints(terrain.graph, route);

    return points.slice(1).map((point, at) => [points[at], point] as const);
  });
  let count = 0;

  for (let at = 0; at < parts.length; at++) {
    const point = grid.toWorld(at % width, Math.floor(at / width));
    const isOffPads = terrain.graph.places.every((place) => Math.hypot(place.point[0] - point[0], place.point[1] - point[1]) > place.radius + 100);

    if (parts[at] === path && isOffPads && segments.some(([a, b]) => getSegmentDistance(point, a, b) <= 20)) {
      count++;
    }
  }
  return count;
};

suite('Map generator routes', () => {
  test('each archetype wears trails on a quarter to a half of its maps, about its own chance', () => {
    for (const archetype of ARCHETYPES) {
      const worn = Array.from({ length: 400 }, (_, seed) => resolveSettings(readGenerationSettings({ archetype: archetype.id, players: 2, seed: seed + 1 })).trails).filter(Boolean).length / 400;

      assert.ok(archetype.trails >= 0.25 && archetype.trails <= 0.5, archetype.id);
      assert.ok(Math.abs(worn - archetype.trails) < 0.07, `${archetype.id}: ${worn} of the maps wear trails`);
    }
  });

  test('key: the routes run from the starts to the sites and other starts, and a map that wears trails paints them along its routes', function () {
    this.timeout(120_000);
    const shaped = getShaped({ archetype: 'openSteppe', players: 2, seed: 2 });
    const { places, routes } = shaped.graph;

    assert.ok(routes.length >= 2, `${routes.length} routes`);
    assert.ok(routes.every((route) => places[route.from].kind === 'start' && route.to !== route.from && places[route.to] !== undefined));
    assert.ok(routes.some((route) => places[route.to].kind !== 'start'), 'a route reaches a site');
    const worn = countTrailCells({ ...shaped, hasRouteTrails: true });
    const bare = countTrailCells({ ...shaped, hasRouteTrails: false });

    assert.ok(worn > 50, `${worn} trail cells on a map that wears trails`);
    assert.ok(bare < worn / 10, `${bare} trail cells on a map that wears none, ${worn} on one that does`);
  });
});
