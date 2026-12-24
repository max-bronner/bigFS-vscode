import { FARM_SHARE, countFarms, findStandingCell, getBuildableShare, labelRegions } from '../../../formats/map/mapCheck';
import { CELL_SIZE, isPassable, type MapGround } from '../../../formats/map/mapGround';
import { getStartWaypointName } from '../../../formats/map/mapSides';
import { getFarmTarget } from '../generatorSettings';
import type { ShapedTerrain } from './shapedTerrain';
import { formatCount } from '../../../core/messages';
import { l10n } from '../../../core/l10n';

export interface ValidationRules {
  castleRadius: number;
  farmRadius: number;
  claimCellSize: number;
  minEdgeDistance: number;
  heightVariation: number;
}

export interface TerrainValidation {
  failures: string[];
  farms: number[];
  buildable: number[];
  nearestOpponent: number[];
  distanceSpread: number;
  fairness: number;
  unreachedPlaces: number[];
}

export const MIN_FARMS = 3;

const WALK_STEP = 2;

export const toWalkNode = (ground: Pick<MapGround, 'columns'>, cell: number): number =>
  Math.floor(Math.floor(cell / ground.columns) / WALK_STEP) * Math.ceil(ground.columns / WALK_STEP) + Math.floor((cell % ground.columns) / WALK_STEP);

export const measureWalks = (ground: MapGround, from: number): Float64Array => {
  const columns = Math.ceil(ground.columns / WALK_STEP);
  const rows = Math.ceil(ground.rows / WALK_STEP);
  const distance = new Int32Array(columns * rows).fill(-1);
  const buckets: number[][] = Array.from({ length: 8 }, () => []);
  const isOpen = (node: number) => isPassable(ground, Math.floor(node / columns) * WALK_STEP * ground.columns + (node % columns) * WALK_STEP);
  const fromNode = Math.floor(Math.floor(from / ground.columns) / WALK_STEP) * columns + Math.floor((from % ground.columns) / WALK_STEP);
  const settled = new Uint8Array(columns * rows);
  let pending = 1;

  distance[fromNode] = 0;
  buckets[0].push(fromNode);
  for (let current = 0; pending > 0; current++) {
    const bucket = buckets[current % 8];

    while (bucket.length) {
      const node = bucket.pop()!;

      pending--;
      if (settled[node] || distance[node] !== current) {
        continue;
      }
      settled[node] = 1;

      const column = node % columns;
      const row = Math.floor(node / columns);

      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const x = column + dx;
          const y = row + dy;
          const next = y * columns + x;

          if ((!dx && !dy) || x < 0 || y < 0 || x >= columns || y >= rows || settled[next] || !isOpen(next)) {
            continue;
          }

          const total = current + (dx && dy ? 7 : 5);

          if (distance[next] < 0 || total < distance[next]) {
            distance[next] = total;
            buckets[total % 8].push(next);
            pending++;
          }
        }
      }
    }
  }
  return Float64Array.from(distance, (value) => (value < 0 ? Infinity : (value * WALK_STEP * CELL_SIZE) / 5));
};

const BUILDABLE_SPREAD = 0.9;

const MAX_FARM_SPREAD = 1;

const MAX_DISTANCE_SPREAD = 0.1;

export const validateTerrain = (terrain: ShapedTerrain, rules: ValidationRules): TerrainValidation => {
  const { walked: ground, graph } = terrain;
  const starts = graph.anchors.starts.map(([x, y], at) => ({ number: at + 1, name: getStartWaypointName(at + 1), x, y }));
  const rule = { minEdgeDistance: rules.minEdgeDistance, heightVariation: rules.heightVariation };
  const failures: string[] = [];
  const buildable = starts.map((start) => getBuildableShare(ground, rule, start.x, start.y, rules.castleRadius));
  const farms = starts.map((start) => countFarms(start, starts, ground, rule, rules.castleRadius, rules.farmRadius, rules.claimCellSize));
  const best = Math.max(0, ...buildable);
  const isEven = graph.anchors.imageKind !== 'none';

  starts.forEach((start, at) => {
    if (buildable[at] < BUILDABLE_SPREAD * best || buildable[at] < BUILDABLE_SPREAD) {
      failures.push(l10n.t('{0}: {1}% of the castle\'s ground is buildable, the best start has {2}%', start.name, Math.round(buildable[at] * 100), Math.round(best * 100)));
    }
    if (farms[at] < MIN_FARMS) {
      failures.push(l10n.t('{0}: {1} over {2}%, {3} needed', start.name, formatCount(farms[at], l10n.t('farm'), l10n.t('farms')), FARM_SHARE * 100, MIN_FARMS));
    }
  });
  const target = getFarmTarget(terrain.settings.resources);
  const counted = farms.map((count) => Math.min(count, target));

  if (isEven && counted.length >= 2 && Math.max(...counted) - Math.min(...counted) > MAX_FARM_SPREAD) {
    failures.push(l10n.t('The starts hold {0} to {1} of the {2} farms over {3}% asked for, more than {4} apart', Math.min(...counted), Math.max(...counted), target, FARM_SHARE * 100, MAX_FARM_SPREAD));
  }

  const labels = labelRegions(ground);
  const startCells = starts.map((start) => findStandingCell(ground, start.x, start.y));
  const home = startCells.find((cell) => cell >= 0 && labels[cell]);

  startCells.forEach((cell, at) => {
    if (cell < 0 || !labels[cell]) {
      failures.push(l10n.t('{0} stands on impassable ground', starts[at].name));
    } else if (home !== undefined && labels[cell] !== labels[home]) {
      failures.push(l10n.t('{0} cannot be reached by ground from {1}', starts[at].name, starts[0].name));
    }
  });
  const unreachedPlaces: number[] = [];

  if (home !== undefined) {
    graph.places.forEach((place, at) => {
      const cell = findStandingCell(ground, ...place.point);

      if (place.kind === 'start' || (cell >= 0 && labels[cell] === labels[home])) {
        return;
      }
      unreachedPlaces.push(at);
      if (place.kind !== 'creep') {
        failures.push(l10n.t('The {0} at {1} cannot be reached by ground', place.kind, place.point.join(', ')));
      }
    });
  }

  let nearestOpponent: number[] = [];
  let distanceSpread = 0;

  if (starts.length >= 2 && !failures.some((failure) => /reached|impassable/.test(failure))) {
    const walks = startCells.map((cell) => measureWalks(ground, cell));

    nearestOpponent = starts.map((_, at) => Math.min(...startCells.filter((_, other) => other !== at).map((cell) => walks[at][toWalkNode(ground, cell)])));
    const mean = nearestOpponent.reduce((sum, value) => sum + value, 0) / nearestOpponent.length;

    distanceSpread = mean > 0 && Number.isFinite(mean) ? Math.sqrt(nearestOpponent.reduce((sum, value) => sum + (value - mean) ** 2, 0) / nearestOpponent.length) / mean : 0;
    if (isEven && distanceSpread > MAX_DISTANCE_SPREAD) {
      failures.push(l10n.t('The walks to the nearest opponent vary by {0}%, more than {1}%', Math.round(distanceSpread * 100), MAX_DISTANCE_SPREAD * 100));
    }
  }
  const fairness = Math.min(best > 0 ? Math.min(...buildable) / best : 1, 1 - distanceSpread);

  return { failures, farms, buildable, nearestOpponent, distanceSpread, fairness: starts.length ? fairness : 1, unreachedPlaces };
};
