import { CELL_SIZE } from '../../../formats/map/mapGround';
import type { LayoutAnchors, WorldPoint } from '../layoutAnchors';
import { hashPoint } from '../noise';
import { pickBridgeModel, type BridgePlan } from './planBridges';
import { getSegmentDistance } from '../../../core/getSegmentDistance';
import { measureChamfer } from './planGrid';
import { forEachInDisc, forEachInRamp } from './planTerraces';
import type { Ford, TerraceLake } from './planWaterLayers';
import type { PlanGrid } from './planGrid';
import type { ResolvedSettings } from '../generationSettings';
import type { RolePlan } from './growRoles';
import type { TerraceGrid } from './layTerraces';
import type { RegionGraph } from './planRegions';
import type { RoutePlan } from './planRoutes';
import type { WaterPlan } from './planWater';
import { toLevel } from './planWater';

const FORD_HALF_LENGTH: [number, number] = [150, 240];
const SEA_FORD_HALF_LENGTH = 110;

const CROSSING_GAP = 12;
const END_GAP = 6;

const ARM_ROOM = 80;

const BANK_REACHES = [60, 110, 160];

const BRIDGE_LANDING = 30;
const BRIDGE_APPROACH = 120;
const APPROACH_SIDE = 45;
const BRIDGE_SHIFT = 7;
const BRIDGE_STEP = 25;

const POND_RADII: [number, number] = [90, 150];
const POND_ROOM = 70;

const POND_SHORE = 1.22;

const POND_GAP = 700;

const EDGE_ROOM = 250;

const ROUTE_ROOM = 90;

export interface CrossingInput {
  settings: ResolvedSettings;
  rules: { castleRadius: number; farmRadius: number };
  grid: PlanGrid;
  anchors: LayoutAnchors;
  graph: RegionGraph;
  roles: RolePlan;
  water: WaterPlan;
  terraces: TerraceGrid;
  routes: RoutePlan;
}

export interface CrossingPlan {
  fords: Ford[];
  bridges: BridgePlan[];
  ponds: TerraceLake[];
}

const findCrossing = (stations: readonly { point: WorldPoint }[], a: WorldPoint, b: WorldPoint): number | undefined => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];

  for (let at = 1; at < stations.length; at++) {
    const p = stations[at - 1].point;
    const q = stations[at].point;
    const ex = q[0] - p[0];
    const ey = q[1] - p[1];
    const denominator = dx * ey - dy * ex;

    if (!denominator) {
      continue;
    }
    const t = ((p[0] - a[0]) * ey - (p[1] - a[1]) * ex) / denominator;
    const u = ((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / denominator;

    if (t >= 0 && t <= 1 && u >= 0 && u < 1) {
      return u < 0.5 ? at - 1 : at;
    }
  }
  return undefined;
};

export const planCrossings = (plan: CrossingInput, seed: number): CrossingPlan => {
  const { grid, graph, roles, terraces, routes, water, settings } = plan;
  const fords: Ford[] = [];
  const bridges: BridgePlan[] = [];
  const sampleAt = ([x, y]: WorldPoint) => {
    const [column, row] = grid.toSample(x, y);
    const c = Math.round(column);
    const r = Math.round(row);

    return c < grid.border || r < grid.border || c >= grid.width - grid.border || r >= grid.height - grid.border ? -1 : r * grid.width + c;
  };
  const lakeRegions = new Set(water.lakes.flatMap((lake) => lake.regions));
  const isInLake = (point: WorldPoint) => {
    const at = sampleAt(point);

    return at >= 0 && lakeRegions.has(graph.labels[at]);
  };
  const seaRegions = new Set(water.seas);
  const isInSea = (point: WorldPoint) => {
    const at = sampleAt(point);

    return at < 0 || seaRegions.has(graph.labels[at]);
  };
  const isDryValley = (point: WorldPoint) => {
    const at = sampleAt(point);

    return at >= 0 && terraces.layers[at] === 0 && !terraces.wild[at] && roles.roles[graph.labels[at]] !== 'wild';
  };
  const routeLines = routes.routes.flatMap((route) => route.regions.slice(1).map((region, at): [WorldPoint, WorldPoint] => [graph.regions[route.regions[at]].centre, graph.regions[region].centre]));

  for (const orbit of water.armOrbits) {
    const leader = water.courses[orbit[0]];
    const levels = water.courseLevels[orbit[0]];
    const valley = water.tidal.has(orbit[0]) ? toLevel(0) - 1 : toLevel(0);
    const crossings = water.tidal.get(orbit[0]) === 0 ? 1 : settings.crossings;
    const count = leader.stations.length;
    const isThrough = orbit.length === 2 && water.courses[orbit[1]].stations.length === count && !leader.endsInLake;
    let reaches = BANK_REACHES;
    const isByOtherArm = (point: WorldPoint, halfWidth: number) =>
      water.courses.some((other, at) => at !== orbit[0] && other.stations.some((each) => Math.hypot(point[0] - each.point[0], point[1] - each.point[1]) < each.halfWidth + halfWidth + ARM_ROOM));
    const isOpen = (station: number) => {
      if (station < 0 || station >= count || levels[station] !== valley) {
        return false;
      }
      for (let at = Math.max(0, station - END_GAP); at <= Math.min(count - 1, station + END_GAP); at++) {
        if (levels[at] !== valley) {
          return false;
        }
      }
      if (leader.endsInLake && station > count - 1 - END_GAP * (reaches.length > 1 ? 2 : 1)) {
        return false;
      }
      const { point, normal, halfWidth } = leader.stations[station];

      if (isInLake(point) || (!isThrough && isByOtherArm(point, halfWidth))) {
        return false;
      }
      return [-1, 1].every((side) => reaches.every((reach) => isDryValley([point[0] + normal[0] * side * (halfWidth + reach), point[1] + normal[1] * side * (halfWidth + reach)])));
    };
    const taken: number[] = [];
    const take = (station: number) => {
      if (isOpen(station) && taken.every((other) => Math.abs(other - station) >= CROSSING_GAP)) {
        taken.push(station);
      }
    };

    const wanted = isThrough ? Math.floor(crossings / 2) + (crossings % 2) : crossings;

    for (const each of [BANK_REACHES, BANK_REACHES.slice(0, 2), BANK_REACHES.slice(0, 1)]) {
      if (taken.length >= wanted) {
        break;
      }
      reaches = each;
      for (const [a, b] of routeLines) {
        const station = findCrossing(leader.stations, a, b);

        if (station !== undefined) {
          for (let offset = 0; offset <= CROSSING_GAP; offset++) {
            if (isOpen(station + offset)) {
              take(station + offset);
              break;
            }
            if (isOpen(station - offset)) {
              take(station - offset);
              break;
            }
          }
        }
      }
      while (taken.length < wanted) {
        let best = -1;
        let bestGap = 0;

        for (let station = 0; station < count; station++) {
          if (!isOpen(station)) {
            continue;
          }
          const gap = Math.min(...taken.map((other) => Math.abs(other - station)), station, isThrough ? Infinity : count - 1 - station);

          if (gap > bestGap) {
            best = station;
            bestGap = gap;
          }
        }
        if (best < 0 || bestGap < CROSSING_GAP / (each.length > 1 ? 1 : 2)) {
          break;
        }
        taken.push(best);
      }
    }
    reaches = BANK_REACHES.slice(0, 1);

    if (isThrough && settings.crossings % 2 && !taken.some((station) => station > count - 1 - CROSSING_GAP)) {
      for (let station = count - 1; station > count - 1 - CROSSING_GAP; station--) {
        if (isOpen(station)) {
          taken.push(station);
          break;
        }
      }
    }
    taken.sort((a, b) => a - b);
    const isLanded = (leaderStation: number) =>
      orbit.every((course, index) => {
        const { stations } = water.courses[course];
        const station = isThrough && index === 1 ? stations.length - 1 - leaderStation : leaderStation;
        const here = stations[station];
        const model = here && pickBridgeModel(here.halfWidth);

        if (!model) {
          return !here;
        }
        const { point, normal, halfWidth } = here;
        const isClearOfWater = (spot: WorldPoint) =>
          !isInLake(spot) &&
          water.pools.every((pool) => Math.hypot(spot[0] - pool.centre[0], spot[1] - pool.centre[1]) > pool.radius * POND_SHORE + BRIDGE_LANDING) &&
          water.courses.every((other, at) =>
            other.stations.every((each, step) => (at === course && Math.abs(step - station) <= 2) || Math.hypot(spot[0] - each.point[0], spot[1] - each.point[1]) > each.halfWidth + BRIDGE_LANDING),
          );

        for (let reach = halfWidth + BRIDGE_STEP; reach <= model.rampEnd + BRIDGE_LANDING; reach += BRIDGE_STEP) {
          const spots = [-1, 1].map((side): WorldPoint => [point[0] + normal[0] * side * reach, point[1] + normal[1] * side * reach]);

          if (!spots.every(isDryValley) || (reach > halfWidth + BRIDGE_LANDING && !spots.every(isClearOfWater))) {
            return false;
          }
        }
        for (let reach = model.rampEnd + BRIDGE_LANDING; reach <= model.rampEnd + BRIDGE_APPROACH; reach += BRIDGE_STEP) {
          for (const side of [-1, 1]) {
            for (const off of [-APPROACH_SIDE, 0, APPROACH_SIDE]) {
              const spot: WorldPoint = [point[0] + normal[0] * side * reach - normal[1] * off, point[1] + normal[1] * side * reach + normal[0] * off];

              if (!isDryValley(spot) || !isClearOfWater(spot) || isInSea(spot)) {
                return false;
              }
            }
          }
        }
        return true;
      });
    if (settings.crossingKind !== 'fords') {
      taken.forEach((station, at) => {
        for (let offset = 0; offset <= BRIDGE_SHIFT; offset++) {
          const moved = [station + offset, station - offset].find((each) => isOpen(each) && isLanded(each) && taken.every((other, index) => index === at || Math.abs(other - each) >= CROSSING_GAP));

          if (moved !== undefined) {
            taken[at] = moved;
            break;
          }
        }
      });
    }
    const isBridged = taken.map((station, at) => {
      const model = pickBridgeModel(leader.stations[station].halfWidth);

      if (!model || settings.crossingKind === 'fords' || !isLanded(station)) {
        return false;
      }
      if (settings.crossingKind === 'bridges') {
        return true;
      }
      return at % 2 === (hashPoint(orbit[0], station, seed) & 1) && taken.length > 1;
    });

    orbit.forEach((course, index) => {
      const { stations } = water.courses[course];
      const isReversed = isThrough && index === 1;

      taken.forEach((leaderStation, at) => {
        const station = isReversed ? stations.length - 1 - leaderStation : leaderStation;

        if (station < 0 || station >= stations.length) {
          return;
        }
        const { point, normal, halfWidth } = stations[station];
        if (isReversed && leaderStation > count - 1 - CROSSING_GAP) {
          return;
        }
        if (isBridged[at]) {
          bridges.push({ course, station, point, direction: normal, layer: water.courseLevels[course][station], model: pickBridgeModel(halfWidth)! });
        } else {
          const share = (hashPoint(orbit[0], leaderStation, seed ^ 0x51f) % 1000) / 1000;

          const isAtSea = water.seas.length > 0 && water.courseLevels[course][station] === toLevel(0) - 1;

          fords.push({ course, station, point, halfLength: isAtSea ? SEA_FORD_HALF_LENGTH : FORD_HALF_LENGTH[0] + (FORD_HALF_LENGTH[1] - FORD_HALF_LENGTH[0]) * share });
        }
      });
    });
  }
  return { fords, bridges, ponds: planPonds(plan, routeLines, seed) };
};

const planPonds = (plan: CrossingInput, routeLines: readonly [WorldPoint, WorldPoint][], seed: number): TerraceLake[] => {
  const { grid, graph, roles, terraces, routes, settings, anchors, water } = plan;
  const { ponds: [least, most], pondLayer } = settings.archetype.water;
  const wanted = least + (hashPoint(seed, 0x90d, 7) % (most - least + 1));

  if (!wanted) {
    return [];
  }
  const { width, height } = grid;
  const count = width * height;
  const blocked = new Uint8Array(count);
  const edge = grid.border + EDGE_ROOM / CELL_SIZE;

  for (let at = 0; at < count; at++) {
    const column = at % width;
    const row = (at - column) / width;
    const role = roles.roles[graph.labels[at]];
    const isRim = (column < width - 1 && terraces.layers[at + 1] !== terraces.layers[at]) || (row < height - 1 && terraces.layers[at + width] !== terraces.layers[at]);

    blocked[at] = terraces.wild[at] || role === 'water' || water.pools.some((pool) => Math.hypot(grid.toWorld(column, row)[0] - pool.centre[0], grid.toWorld(column, row)[1] - pool.centre[1]) < pool.radius * 1.3) || role === 'wild' || isRim || column < edge || row < edge || column >= width - edge || row >= height - edge ? 1 : 0;
  }
  for (const start of roles.starts) {
    forEachInDisc(grid, start, plan.rules.castleRadius + 2 * plan.rules.farmRadius, (at) => (blocked[at] = 1));
  }
  for (const ramp of routes.ramps) {
    forEachInRamp(grid, ramp, ROUTE_ROOM, (at) => (blocked[at] = 1));
  }
  const room = measureChamfer(blocked, width, height, 1);
  const top = Math.max(0, settings.layers - 1);
  const lowest = Math.round(pondLayer * top);
  const ponds: TerraceLake[] = [];
  const candidates = graph.regions
    .map((region, at) => ({ region, at, order: hashPoint(at, 0x9e1, seed) }))
    .filter(({ region, at }) => Math.min(...graph.images[at]) === at && ['open', 'flank', 'highland', 'expansion'].includes(roles.roles[at]) && terraces.layers[toSampleIndex(plan, region.centre)] >= lowest)
    .sort((a, b) => a.order - b.order);

  for (const { region } of candidates) {
    if (ponds.length >= wanted * Math.max(1, graph.images[0]?.length ?? 1)) {
      break;
    }
    const centre = region.centre;
    const at = toSampleIndex(plan, centre);
    const radius = Math.min(POND_RADII[1], (room[at] * CELL_SIZE - POND_ROOM) / POND_SHORE);
    const line = Math.min(Infinity, ...routeLines.map(([a, b]) => getSegmentDistance(centre, a, b)));

    if (radius < POND_RADII[0] || line < radius + ROUTE_ROOM) {
      continue;
    }
    const copies = anchors.getImages(...centre).filter(([x, y], index, all) => all.findIndex(([ox, oy]) => Math.hypot(ox - x, oy - y) < 1) === index);
    const isCrowded = copies.some(
      (copy, index) =>
        ponds.some((pond) => Math.hypot(pond.centre[0] - copy[0], pond.centre[1] - copy[1]) < POND_GAP) ||
        copies.slice(0, index).some((other) => Math.hypot(other[0] - copy[0], other[1] - copy[1]) < POND_GAP),
    );

    if (isCrowded) {
      continue;
    }
    for (const copy of copies) {
      ponds.push({ centre: copy, radius, layer: toLevel(terraces.layers[at]) });
    }
  }
  return ponds;
};

const toSampleIndex = (plan: Pick<CrossingInput, 'grid'>, [x, y]: WorldPoint): number => {
  const [column, row] = plan.grid.toSample(x, y);

  return Math.min(plan.grid.height - 1, Math.max(0, Math.round(row))) * plan.grid.width + Math.min(plan.grid.width - 1, Math.max(0, Math.round(column)));
};
