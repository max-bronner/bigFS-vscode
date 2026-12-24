import { CELL_SIZE } from '../../../formats/map/mapGround';
import type { WorldPoint } from '../layoutAnchors';
import { getFractalNoise } from '../noise';
import { blurField, measureChamfer } from '../plan/planGrid';
import type { MapPlan } from '../plan/planMap';
import { toLevel } from '../plan/planWater';

const SEA_INSET = 100;
const SEA_WANDER = 130;
const SEA_WANDER_SCALE = 620;

const RAGGED_WANDER = 42;
const RAGGED_SCALE = 170;

export const SHORE_SETBACK = 2;

const SHORE_BLUR = 9;

export const floodSea = ({ grid, water, graph, terraces, roles, settings }: MapPlan, seed: number): Uint8Array => {
  const { width, height } = grid;
  const wet = new Uint8Array(width * height);

  if (!water.seas.length) {
    return wet;
  }
  const seas = new Set(water.seas);
  const inside = Uint8Array.from(graph.labels, (label, at) => (seas.has(label) && !terraces.wild[at] ? 1 : 0));
  const land = Uint8Array.from(graph.labels, (label, at) => (inside[at] || roles.roles[label] === 'water' ? 0 : 1));
  const fromLand = blurField(measureChamfer(land, width, height, 1), width, height, SHORE_BLUR);

  for (let at = 0; at < wet.length; at++) {
    if (!inside[at]) {
      continue;
    }
    const [x, y] = grid.toWorld(at % width, Math.floor(at / width));
    const worn = settings.coast === 'cliffs' ? (getFractalNoise(x, y, RAGGED_SCALE, seed ^ 0x3a99, 3) - 0.5) * 2 * RAGGED_WANDER : 0;
    const wander = (getFractalNoise(x, y, SEA_WANDER_SCALE, seed ^ 0x5ea1, 2) - 0.5) * 2 * SEA_WANDER + worn;

    wet[at] = fromLand[at] * CELL_SIZE + wander > SEA_INSET ? 1 : 0;
  }
  return wet;
};

export const holdToShore = (levels: number[], points: readonly WorldPoint[], shore: Uint8Array, { grid, settings }: MapPlan): void => {
  if (settings.coast !== 'cliffs') {
    return;
  }
  const seaLevel = toLevel(0) - 1;
  const isAtSea = (at: number) => {
    const [column, row] = grid.toSample(...points[Math.min(points.length - 1, Math.max(0, at))]).map(Math.round);

    return !!shore[Math.min(grid.height - 1, Math.max(0, row)) * grid.width + Math.min(grid.width - 1, Math.max(0, column))];
  };

  for (const step of [1, -1]) {
    for (let at = step > 0 ? 1 : levels.length - 2; at >= 0 && at < levels.length; at += step) {
      if (levels[at] === seaLevel && levels[at - step] > seaLevel && !Array.from({ length: SHORE_SETBACK + 1 }, (_, ahead) => isAtSea(at + step * ahead)).some(Boolean)) {
        levels[at] = levels[at - step];
      }
    }
  }
};
