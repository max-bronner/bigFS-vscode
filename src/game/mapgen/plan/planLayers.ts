import { hashPoint } from '../noise';
import type { LayerPick } from '../archetypes/archetypeTypes';
import type { ResolvedSettings } from '../generationSettings';
import type { RolePlan } from './growRoles';
import type { RegionGraph } from './planRegions';

export const BASE_LAYER_HEIGHT = 100;

const SEA_FLOOR = 40;

export const getBaseHeight = ({ seaDrop }: Pick<ResolvedSettings, 'seaDrop'>): number => Math.max(BASE_LAYER_HEIGHT, seaDrop + SEA_FLOOR);

const DEPTH_BANDS_FROM = 0.45;

const SPAN_DEPTH = 0.4;

export interface LayerPlan {
  heights: number[];
  layers: number[];
}

const resolvePick = (pick: LayerPick, top: number, depth: number, bands?: [number, number]): number | undefined => {
  if (pick === 'between') {
    return undefined;
  }
  if (pick !== 'depth') {
    return Math.min(top, Math.max(0, Math.round(pick * top)));
  }
  if (bands && top >= 2) {
    const share = (depth - bands[0]) / (bands[1] - bands[0]);

    return share >= 1 ? 0 : Math.max(1, top - 1 - Math.floor(Math.max(0, share) * (top - 1)));
  }
  const share = Math.min(1, Math.max(0, (depth - DEPTH_BANDS_FROM) / (1 - DEPTH_BANDS_FROM)));

  return Math.max(0, top - 1 - Math.floor(share * top));
};

export const planLayers = (graph: RegionGraph, roles: RolePlan, settings: ResolvedSettings, seed: number): LayerPlan => {
  const { regions, images } = graph;
  const top = Math.max(0, settings.layers - 1);
  const heights = Array.from({ length: settings.layers }, (_, at) => getBaseHeight(settings) + at * settings.layerStep);
  const { byRole, depthBands } = settings.archetype.layers;
  const layers: (number | undefined)[] = regions.map((_, region) => {
    const role = roles.roles[region];
    const pick = byRole[role] ?? 'between';

    return role === 'wild' ? undefined : resolvePick(pick, top, roles.sectors[region].depth, depthBands);
  });

  if (top > 0 && settings.bases !== 'same') {
    const isNearStart = (region: number) => roles.startRegions.some((start) => start === region || regions[start].neighbours.includes(region));

    regions.forEach((_, region) => {
      const owner = roles.owners[region];

      if (roles.roles[region] !== 'base' || owner < 0 || layers[region] === undefined || (settings.bases === 'span' && isNearStart(region))) {
        return;
      }
      if (settings.bases === 'rows' && owner % 2 === 1) {
        layers[region] = Math.max(0, layers[region]! - 1);
      } else if (settings.bases === 'span' && roles.sectors[region].depth > SPAN_DEPTH && hashPoint(Math.min(...images[region]), 0x5a, seed) % 3 !== 0) {
        layers[region] = Math.max(0, layers[region]! - 1);
      }
    });
  }
  for (let pass = 0; pass < 3 && layers.some((layer, region) => layer === undefined && roles.roles[region] !== 'wild'); pass++) {
    const next = [...layers];

    regions.forEach((region, at) => {
      if (layers[at] !== undefined || roles.roles[at] === 'wild') {
        return;
      }
      const votes = new Array<number>(top + 1).fill(0);

      region.neighbours.forEach((other) => layers[other] !== undefined && roles.roles[other] !== 'wild' && votes[layers[other]!]++);
      const most = Math.max(...votes);

      next[at] = most ? votes.indexOf(most) : pass === 2 ? 0 : undefined;
    });
    layers.splice(0, layers.length, ...next);
  }
  const placed = layers.map((layer) => layer ?? 0);

  regions.forEach((region, at) => {
    const role = roles.roles[at];

    if (role === 'wild' || role === 'base' || role === 'water') {
      return;
    }
    const around = region.neighbours.filter((other) => roles.roles[other] !== 'wild').map((other) => placed[other]);

    if (around.length && around.every((layer) => layer === around[0]) && around[0] !== placed[at]) {
      layers[at] = around[0];
    }
  });
  const final = layers.map((layer) => layer ?? 0);

  regions.forEach((region, at) => {
    if (roles.roles[at] === 'wild') {
      const around = region.neighbours.filter((other) => roles.roles[other] !== 'wild').map((other) => final[other]);

      final[at] = around.length ? Math.max(...around) : top;
    }
  });
  return liftPits(graph, roles, { heights, layers: final });
};

const PIT_ROUNDS = 3;

export const liftPits = (graph: RegionGraph, roles: RolePlan, plan: LayerPlan): LayerPlan => {
  const layers = [...plan.layers];

  for (let round = 0; round < PIT_ROUNDS; round++) {
    let lifted = 0;

    graph.regions.forEach((region, at) => {
      const role = roles.roles[at];

      if (role === 'wild' || role === 'base' || role === 'water' || role === 'contested') {
        return;
      }
      const around = region.neighbours.filter((other) => roles.roles[other] !== 'wild').map((other) => layers[other]);

      if (around.length && Math.min(...around) > layers[at]) {
        layers[at] = Math.min(...around);
        lifted++;
      }
    });
    if (!lifted) {
      break;
    }
  }
  return { heights: plan.heights, layers };
};

export const limitRimRise = (graph: RegionGraph, roles: RolePlan, plan: LayerPlan, most: number, fixed: readonly boolean[]): LayerPlan => {
  const layers = [...plan.layers];
  const isWalkable = (region: number) => roles.roles[region] !== 'wild' && roles.roles[region] !== 'water';
  const walkableAround = (region: number) => graph.regions[region].neighbours.filter(isWalkable).map((other) => layers[other]);
  const rounds = graph.regions.length * plan.heights.length;

  for (let round = 0, changed = true; changed && round < rounds; round++) {
    changed = false;
    graph.regions.forEach((_, at) => {
      const around = walkableAround(at);

      if (isWalkable(at) && !fixed[at] && around.length && layers[at] > Math.min(...around) + most) {
        layers[at] = Math.min(...around) + most;
        changed = true;
      }
    });
  }
  for (let round = 0, changed = true; changed && round < rounds; round++) {
    changed = false;
    graph.regions.forEach((_, at) => {
      const around = walkableAround(at);

      if (isWalkable(at) && roles.roles[at] !== 'base' && around.length && layers[at] < Math.max(...around) - most) {
        layers[at] = Math.max(...around) - most;
        changed = true;
      }
    });
  }
  graph.regions.forEach((_, at) => {
    const around = walkableAround(at);

    if (roles.roles[at] === 'wild' && around.length) {
      layers[at] = Math.max(...around);
    }
  });
  return { heights: plan.heights, layers };
};
