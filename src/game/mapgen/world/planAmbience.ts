import { CELL_SIZE } from '../../../formats/map/mapGround';
import { findBiomeProfile } from '../biomes/biomeProfiles';
import { listDistinctImages } from '../farmZones';
import { toPlainAnchors, type WorldPoint } from '../layoutAnchors';
import { createRandom } from '../noise';
import type { ShapedTerrain } from '../terrain/shapedTerrain';
import type { DetailLevel } from '../terrain/terrainPlanSettings';
import { BIRD_EMITTER, CIVILIAN_OWNER, type ResolvedObjectSets, type WorldObject } from './objectSets';
import type { PlacementGround } from './placementGround';

export interface AmbienceOptions {
  objects: ResolvedObjectSets;
  level: DetailLevel;
  trees: readonly WorldObject[];
}

const FLOCKS: Record<DetailLevel, number> = { low: 1, medium: 2, high: 3 };

const START_GAP = 600;
const FLOCK_GAP = 900;

export const planAmbience = (terrain: ShapedTerrain, ground: PlacementGround, { objects, level, trees }: AmbienceOptions): WorldObject[] => {
  const { settings, graph } = terrain;
  const anchors = terrain.hasNaturalDetails ? toPlainAnchors(graph.anchors) : graph.anchors;
  const laid: WorldObject[] = [];
  const lay = (template: string, role: WorldObject['role'], [x, y]: WorldPoint) =>
    laid.push({ template, role, x: Math.round(x), y: Math.round(y), angle: 0, owner: CIVILIAN_OWNER });
  const home = objects.sets[0] && findBiomeProfile(objects.sets[0].id);
  const stream = home && objects.scenery[home.stream.toLowerCase()];

  if (stream) {
    lay(stream.template, 'sound', [((settings.width - 2 * settings.border) * CELL_SIZE) / 2, ((settings.height - 2 * settings.border) * CELL_SIZE) / 2]);
  }
  const emitter = objects.scenery[BIRD_EMITTER.toLowerCase()];
  const wooded = trees.filter(({ x, y }) => {
    const cell = ground.getCell([x, y]);
    const set = cell >= 0 ? objects.sets[Math.min(objects.sets.length - 1, ground.biomes[cell])] : undefined;

    return set && findBiomeProfile(set.id)?.hasBirdFlocks && anchors.isCanonical(x, y) && ground.starts.every(([sx, sy]) => Math.hypot(x - sx, y - sy) >= START_GAP);
  });
  const random = createRandom(settings.seed, 0xb17d);
  const flocks: WorldPoint[] = [];

  for (let tries = 0; emitter && wooded.length && tries < 200 && flocks.length < FLOCKS[level]; tries++) {
    const { x, y } = wooded[Math.floor(random.next() * wooded.length)];

    if (flocks.every(([fx, fy]) => Math.hypot(x - fx, y - fy) >= FLOCK_GAP)) {
      for (const image of listDistinctImages(anchors, x, y)) {
        flocks.push(image);
        lay(emitter.template, 'flock', image);
      }
    }
  }
  return laid;
};
