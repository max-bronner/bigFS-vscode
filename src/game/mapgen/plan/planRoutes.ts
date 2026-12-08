import type { FarmZone } from '../farmZones';
import type { LayoutAnchors, WorldPoint } from '../layoutAnchors';
import { hashPoint } from '../noise';
import { measureChamfer, type PlanGrid } from './planGrid';
import { doRampsOverlap, forEachInDisc, type Ramp } from './planTerraces';
import type { ChokeWidth } from '../archetypes/archetypeTypes';
import type { ResolvedSettings } from '../generationSettings';
import type { RolePlan } from './growRoles';
import type { LayerPlan } from './planLayers';
import { getEdgeKey, type RegionGraph } from './planRegions';
import type { RimPlan } from './planRims';
import { getRoomRadius, type TerraceGrid } from './layTerraces';
import type { WaterCourse } from './planWaterCourses';
import { getSegmentDistance, type Place, type Route } from './planLayoutGraph';

export type RouteKind = 'expansion' | 'contested' | 'neighbour' | 'entrance' | 'access';

export interface RegionRoute {
  kind: RouteKind;
  player: number;
  regions: number[];
}

export interface RoutePlan {
  routes: RegionRoute[];
  ramps: Ramp[];
  entrances: number[];
  unreached: number[];
  chokes: number[];
}

const CHOKE_WIDTHS: Record<ChokeWidth, number> = { narrow: 320, normal: 420, open: 540 };
const ROUTE_WIDTH = 480;

const RIM_CANDIDATES = 60;

const LEAST_RAMP_WIDTH = 160;
const EDGE_SHARE = 1.4;

const RAMP_GRADIENT = 0.24;
const STEEP_RAMP_GRADIENT = 0.32;

const LEAST_LEVEL_EDGE = 140;

const FARM_CLEARANCE = 20;

const RIVER_CLEARANCE = 80;

const RAMP_OVERLAP = 20;

const PAD_CLEARANCE = 60;

const ACCESS_ROUNDS = 24;
const ACCESS_AREA = 0.6;

const RAMP_COST = 2.5;
const SLOPE_BAND_COST = 1.3;
const WATER_COST = 4;

export const planRoutes = (
  grid: PlanGrid,
  anchors: LayoutAnchors,
  graph: RegionGraph,
  roles: RolePlan,
  layers: LayerPlan,
  rims: RimPlan,
  farms: readonly FarmZone[],
  terraces: TerraceGrid,
  courses: readonly WaterCourse[],
  settings: ResolvedSettings,
  seed: number,
  seas: readonly number[] = [],
): RoutePlan => {
  const { regions, images } = graph;
  const count = regions.length;
  const starts = roles.starts;
  const seaRegions = new Set(seas);
  const isOpen = (region: number) => roles.roles[region] !== 'wild' && !seaRegions.has(region);
  const isPinched = (a: number, b: number) => layers.layers[a] === layers.layers[b] && (graph.edges.get(getEdgeKey(a, b)) ?? 0) < LEAST_LEVEL_EDGE;
  const stepCost = (from: number, to: number) => {
    const [ax, ay] = regions[from].centre;
    const [bx, by] = regions[to].centre;
    const length = Math.hypot(bx - ax, by - ay);
    const rim = rims.byEdge.get(getEdgeKey(from, to));
    const rise = Math.abs(layers.layers[from] - layers.layers[to]);
    const layerFactor = !rise ? 1 : rim?.style === 'slopeBand' ? SLOPE_BAND_COST : RAMP_COST * rise * rise;
    const narrow = layers.layers[from] !== layers.layers[to] && (graph.edges.get(getEdgeKey(from, to)) ?? 0) < LEAST_RAMP_WIDTH * 1.4 ? 6 : 1;

    return length * layerFactor * narrow * (roles.roles[to] === 'water' ? WATER_COST : 1);
  };
  const findWay = (from: number, isTarget: (region: number) => boolean, closed: ReadonlySet<number> = new Set()): number[] | undefined => {
    const cost = new Float64Array(count).fill(Infinity);
    const previous = new Int32Array(count).fill(-1);
    const settled = new Uint8Array(count);

    cost[from] = 0;
    for (;;) {
      let current = -1;

      for (let at = 0; at < count; at++) {
        if (!settled[at] && cost[at] < Infinity && (current < 0 || cost[at] < cost[current])) {
          current = at;
        }
      }
      if (current < 0) {
        return undefined;
      }
      if (current !== from && isTarget(current)) {
        const way: number[] = [];

        for (let at = current; at >= 0; at = previous[at]) {
          way.unshift(at);
        }
        return way;
      }
      settled[current] = 1;
      for (const next of regions[current].neighbours) {
        if (!isOpen(next) || closed.has(getEdgeKey(current, next)) || isPinched(current, next)) {
          continue;
        }
        const total = cost[current] + stepCost(current, next);

        if (total < cost[next]) {
          cost[next] = total;
          previous[next] = current;
        }
      }
    }
  };
  const imageCount = images[0]?.length ?? 1;
  const playerImages = roles.startRegions.map((region) => Array.from({ length: imageCount }, (_, image) => roles.startRegions.indexOf(images[region][image])));
  const leaders = roles.startRegions.map((_, player) => !playerImages.slice(0, player).some((each) => each.includes(player)));
  const routes: RegionRoute[] = [];
  const seen = new Set<string>();
  const addRoute = (route: RegionRoute) => {
    for (let image = 0; image < imageCount; image++) {
      const copy = route.regions.map((region) => images[region][image]);
      const key = (copy[0] < copy[copy.length - 1] ? copy : [...copy].reverse()).join(' ');

      if (!seen.has(key)) {
        seen.add(key);
        routes.push({ kind: route.kind, player: playerImages[route.player]?.[image] ?? route.player, regions: copy });
      }
    }
  };
  const isOwnBase = (player: number) => (region: number) => roles.roles[region] === 'base' && roles.owners[region] === player;
  const entrances = starts.map(() => 0);
  const listEntrances = (player: number): Set<number>[] => {
    const outside = new Set<number>();
    const edges = new Map<number, number>();

    regions.forEach((region, at) => {
      if (!isOwnBase(player)(at)) {
        return;
      }
      for (const next of region.neighbours) {
        if (isOwnBase(player)(next) || !isOpen(next)) {
          continue;
        }
        const key = getEdgeKey(at, next);
        const isLevel = layers.layers[at] === layers.layers[next];
        const isClimbed = rims.byEdge.get(key)?.style === 'slopeBand' || routes.some((route) => route.regions.some((each, step) => step > 0 && getEdgeKey(route.regions[step - 1], each) === key));

        if (isLevel || isClimbed) {
          outside.add(next);
          edges.set(next, key);
        }
      }
    });
    const groups: Set<number>[] = [];
    const grouped = new Set<number>();

    for (const first of outside) {
      if (grouped.has(first)) {
        continue;
      }
      const group = new Set<number>([first]);
      const queue = [first];

      grouped.add(first);
      while (queue.length) {
        for (const next of regions[queue.pop()!].neighbours) {
          if (outside.has(next) && !grouped.has(next)) {
            grouped.add(next);
            group.add(next);
            queue.push(next);
          }
        }
      }
      groups.push(new Set([...group].map((region) => edges.get(region)!)));
    }
    return groups;
  };

  if (starts.length >= 1) {
    roles.startRegions.forEach((start, player) => {
      if (!leaders[player]) {
        return;
      }
      regions.forEach((_, at) => {
        if (roles.roles[at] === 'expansion' && roles.owners[at] === player) {
          const way = findWay(start, (region) => region === at);

          if (way) {
            addRoute({ kind: 'expansion', player, regions: way });
          }
        }
      });
      const contested = findWay(start, (region) => roles.roles[region] === 'contested');

      if (contested) {
        addRoute({ kind: 'contested', player, regions: contested });
      }
      const others = starts
        .map(([x, y], other) => ({ other, distance: Math.hypot(x - starts[player][0], y - starts[player][1]) }))
        .filter(({ other }) => other !== player)
        .sort((a, b) => a.distance - b.distance)
        .slice(0, 2);

      for (const { other } of others) {
        const way = findWay(start, (region) => region === roles.startRegions[other]);

        if (way) {
          addRoute({ kind: 'neighbour', player, regions: way });
        }
      }
    });
    roles.startRegions.forEach((start, player) => {
      if (!leaders[player]) {
        return;
      }
      for (let tries = 0; tries < settings.entrances && listEntrances(player).length < settings.entrances; tries++) {
        const closed = new Set<number>(listEntrances(player).flatMap((group) => [...group]));
        const way = findWay(start, (region) => roles.roles[region] === 'contested' || roles.roles[region] === 'open' || roles.roles[region] === 'flank', closed);

        if (!way) {
          break;
        }
        addRoute({ kind: 'entrance', player, regions: way });
      }
    });
    starts.forEach((_, player) => (entrances[player] = listEntrances(player).length));
  }

  const ramps: Ramp[] = [];
  const riverRoom = measureRiverRoom(grid, courses);
  const widths = new Map<number, number>();
  const climbed = new Set<number>();
  const chokes: number[] = [];

  const blocked = placeRamps(grid, anchors, graph, roles, layers, rims, farms, terraces, riverRoom, widths, routes, settings, seed, ramps, climbed, chokes);
  const meanArea = regions.reduce((sum, region) => sum + region.samples, 0) / Math.max(1, count);

  const findReached = (): Uint8Array => {
    const reached = new Uint8Array(count);
    const queue = roles.startRegions.slice(0, 1);

    queue.forEach((region) => (reached[region] = 1));
    while (queue.length) {
      const region = queue.pop()!;

      for (const next of regions[region].neighbours) {
        const key = getEdgeKey(region, next);

        if (!reached[next] && isOpen(next) && ((layers.layers[next] === layers.layers[region] && !isPinched(region, next)) || rims.byEdge.get(key)?.style === 'slopeBand' || climbed.has(key))) {
          reached[next] = 1;
          queue.push(next);
        }
      }
    }
    return reached;
  };

  for (let round = 0; round < ACCESS_ROUNDS && starts.length; round++) {
    const reached = findReached();
    const cut = regions.map((_, at) => at).find((at) => {
      if (reached[at] || !isOpen(at)) {
        return false;
      }
      let area = 0;
      const seen = new Set([at]);
      const stack = [at];

      while (stack.length) {
        const region = stack.pop()!;

        area += regions[region].samples;
        for (const next of regions[region].neighbours) {
          if (!seen.has(next) && !reached[next] && isOpen(next) && layers.layers[next] === layers.layers[at]) {
            seen.add(next);
            stack.push(next);
          }
        }
      }
      return area >= ACCESS_AREA * meanArea || ['base', 'expansion', 'contested'].includes(roles.roles[at]);
    });

    if (cut === undefined) {
      break;
    }
    const way = findWay(cut, (region) => reached[region] === 1, blocked);

    if (!way) {
      break;
    }
    const before = routes.length;

    addRoute({ kind: 'access', player: -1, regions: way });
    for (const key of placeRamps(grid, anchors, graph, roles, layers, rims, farms, terraces, riverRoom, widths, routes.slice(before), settings, seed, ramps, climbed, chokes)) {
      blocked.add(key);
    }
  }

  const reached = starts.length ? findReached() : new Uint8Array(count).fill(1);

  return { routes, ramps, entrances, chokes, unreached: regions.map((_, at) => at).filter((at) => !reached[at] && isOpen(at)) };
};

const RAMP_REACH = 500;

export const listLayoutRoutes = (grid: PlanGrid, graph: RegionGraph, roles: RolePlan, layers: LayerPlan, plan: RoutePlan, chokes: ChokeWidth, places: readonly Place[]): Route[] => {
  const placeOf = new Map<number, number>();

  places.forEach((place, at) => {
    const region = place.kind === 'start' ? roles.startRegions[place.owner] : regionAt(grid, graph, place.point);

    if (region !== undefined && region >= 0 && !placeOf.has(region)) {
      placeOf.set(region, at);
    }
  });
  const findPlaced = (end: number): number[] | undefined => {
    const previous = new Map<number, number>([[end, -1]]);
    const queue = [end];
    const isAlike = (region: number) => roles.roles[region] === roles.roles[end] && roles.owners[region] === roles.owners[end] && layers.layers[region] === layers.layers[end];

    for (let head = 0; head < queue.length; head++) {
      const region = queue[head];

      if (placeOf.has(region)) {
        const way: number[] = [];

        for (let at = region; at !== end; at = previous.get(at)!) {
          way.unshift(at);
        }
        return way;
      }
      for (const next of graph.regions[region].neighbours) {
        if (!previous.has(next) && isAlike(next)) {
          previous.set(next, region);
          queue.push(next);
        }
      }
    }
    return undefined;
  };
  const kept = new Map<string, Route>();

  for (const route of plan.routes) {
    const from = places.findIndex((place) => place.kind === 'start' && place.owner === route.player);
    const onward = route.kind === 'access' || from < 0 ? undefined : findPlaced(route.regions[route.regions.length - 1]);

    if (!onward) {
      continue;
    }
    const regions = [...route.regions, ...onward];
    const to = placeOf.get(regions[regions.length - 1])!;

    if (to === from) {
      continue;
    }
    const via: WorldPoint[] = [];

    for (let at = 1; at < regions.length; at++) {
      const [low, high] = [layers.layers[regions[at - 1]], layers.layers[regions[at]]];

      if (low !== high) {
        const ramp = findRamp(plan.ramps, graph.regions[regions[at - 1]].centre, graph.regions[regions[at]].centre, Math.min(low, high));

        if (ramp) {
          const [dx, dy] = ramp.direction;
          const ends: WorldPoint[] = [-1, 1].map((end): WorldPoint => [ramp.centre[0] + (dx * end * ramp.length) / 2, ramp.centre[1] + (dy * end * ramp.length) / 2]);

          via.push(...(high > low ? ends : ends.reverse()));
        }
      }
      if (at < regions.length - 1) {
        via.push(graph.regions[regions[at]].centre);
      }
    }
    const kind = route.kind === 'neighbour' ? 'choke' : route.kind === 'expansion' ? 'open' : 'normal';
    const key = from < to ? `${from} ${to}` : `${to} ${from}`;
    const found = kept.get(key);

    if (!found || via.length < found.via.length) {
      kept.set(key, { from, to, kind, width: kind === 'choke' ? CHOKE_WIDTHS[chokes] : ROUTE_WIDTH, via });
    }
  }
  return [...kept.values()];
};

const regionAt = (grid: PlanGrid, graph: RegionGraph, [x, y]: WorldPoint): number => {
  const [column, row] = grid.toSample(x, y);

  return graph.labels[Math.round(row) * grid.width + Math.round(column)] ?? -1;
};

const findRamp = (ramps: readonly Ramp[], a: WorldPoint, b: WorldPoint, lower: number): Ramp | undefined => {
  let best: Ramp | undefined;
  let nearest = RAMP_REACH;

  for (const ramp of ramps) {
    const distance = getSegmentDistance(ramp.centre, a, b);

    if (ramp.lower <= lower && ramp.lower + ramp.rise > lower && distance < nearest) {
      best = ramp;
      nearest = distance;
    }
  }
  return best;
};

const placeRamps = (
  grid: PlanGrid,
  anchors: LayoutAnchors,
  graph: RegionGraph,
  roles: RolePlan,
  layers: LayerPlan,
  rims: RimPlan,
  farms: readonly FarmZone[],
  terraces: TerraceGrid,
  riverRoom: Float32Array,
  widths: Map<number, number>,
  routes: readonly RegionRoute[],
  settings: ResolvedSettings,
  seed: number,
  ramps: Ramp[],
  placed: Set<number>,
  chokes: number[],
): Set<number> => {
  const { labels, images } = graph;
  const failed = new Set<number>();
  const step = settings.layerStep;
  const done = new Set<number>(placed);
  const counted = new Set<number>();
  const padReach = 140 + PAD_CLEARANCE;
  const roomReach = getRoomRadius(140, farms[0]?.radius ?? 300);
  const routeEdges: { low: number; high: number; width: number; isChoke: boolean }[] = [];
  const boundaries = listRimSamples(grid, labels, terraces);

  for (const route of routes) {
    route.regions.forEach((region, at) => {
      if (!at) {
        return;
      }
      const previous = route.regions[at - 1];
      const key = getEdgeKey(previous, region);
      const rim = rims.byEdge.get(key);

      if (!rim || rim.style === 'slopeBand' || done.has(key)) {
        if (route.kind === 'neighbour' && widths.has(key) && !counted.has(key)) {
          counted.add(key);
          chokes.push(widths.get(key)!);
        }
        return;
      }
      done.add(key);
      const jitter = 1 + ((hashPoint(Math.min(...images[rim.low]), Math.min(...images[rim.high]), seed) % 100) / 100 - 0.5) * 0.2;

      routeEdges.push({ low: rim.low, high: rim.high, width: (route.kind === 'neighbour' ? CHOKE_WIDTHS[settings.chokes] : ROUTE_WIDTH) * jitter, isChoke: route.kind === 'neighbour' });
    });
  }
  for (const edge of routeEdges) {
    const key = getEdgeKey(edge.low, edge.high);

    if (placed.has(key)) {
      continue;
    }
    const highLayer = layers.layers[edge.high];
    const direct = (boundaries.get(edge.low * 65536 + edge.high) ?? []).filter((point) => point.layer === highLayer);
    const merged = [...(boundaries.get(edge.low * 65536 + edge.low) ?? []), ...(boundaries.get(edge.high * 65536 + edge.high) ?? [])].filter((point) => point.layer === highLayer);

    if (!direct.length && !merged.length) {
      continue;
    }
    const centreOf = (points: readonly WorldPoint[]): WorldPoint => [points.reduce((sum, [x]) => sum + x, 0) / points.length, points.reduce((sum, [, y]) => sum + y, 0) / points.length];
    const middle = centreOf(direct.length ? direct.map((point) => point.point) : merged.map((point) => point.point));
    const byMiddle = (a: WorldPoint, b: WorldPoint) => Math.hypot(a[0] - middle[0], a[1] - middle[1]) - Math.hypot(b[0] - middle[0], b[1] - middle[1]);
    const nearest = (points: readonly RimSample[]) => points.map((point) => point.point).sort(byMiddle).filter((_, at) => at % 2 === 0).slice(0, RIM_CANDIDATES);
    const boundary = [...nearest(direct), ...nearest(merged)];
    const rise = Math.max(1, layers.layers[edge.high] - layers.layers[edge.low]);
    const width = Math.max(LEAST_RAMP_WIDTH, Math.min(edge.width, (graph.edges.get(key) ?? 0) * EDGE_SHARE));
    const [lowX, lowY] = graph.regions[edge.low].centre;
    const [highX, highY] = graph.regions[edge.high].centre;

    const lands = (ramp: Ramp): boolean => {
      const [dx, dy] = ramp.direction;

      return [-1, 0, 1].every((side) =>
        [
          [-1, ramp.lower],
          [1, ramp.lower + ramp.rise],
        ].every(([end, layer]) => {
          const x = ramp.centre[0] + dx * (end * ramp.length) / 2 - dy * (side * ramp.width) / 2.5;
          const y = ramp.centre[1] + dy * (end * ramp.length) / 2 + dx * (side * ramp.width) / 2.5;
          const [column, row] = grid.toSample(x, y);
          const at = Math.round(row) * grid.width + Math.round(column);

          return column >= 0 && row >= 0 && column < grid.width && row < grid.height && terraces.layers[at] === layer && !terraces.wild[at];
        }),
      );
    };

    let isPlaced = false;

    for (const [tried, gradient] of [RAMP_GRADIENT, STEEP_RAMP_GRADIENT].flatMap((each) => [1, 0.85, 0.7, 0.55].map((share) => [Math.max(LEAST_RAMP_WIDTH, width * share), each]))) {
      const length = (rise * step) / gradient;
      const fits = (rimPoint: WorldPoint, isStandingOut: boolean): Ramp[] | undefined => {
        const direction = getUphill(grid, terraces, rimPoint, [highX - lowX, highY - lowY]);
        const shift = isStandingOut ? length / 2 - RAMP_OVERLAP : 0;
        const candidate: WorldPoint = [rimPoint[0] - direction[0] * shift, rimPoint[1] - direction[1] * shift];
        const copies = copyRamp(anchors, { centre: candidate, direction, width: tried, length, lower: layers.layers[edge.low], rise });
        const isClear =
          lands(copies[0]) &&
          copies.every(
            (copy) =>
              roles.starts.every(([sx, sy]) => getRampDistance(copy, [sx, sy]) > (isStandingOut ? padReach : roomReach)) &&
              farms.every((farm) => getRampDistance(copy, farm.centre) > farm.radius + FARM_CLEARANCE) &&
              isClearOfRivers(grid, riverRoom, copy) &&
              ramps.every((other) => !doRampsOverlap(copy, other)),
          ) && copies.every((copy, at) => copies.slice(0, at).every((other) => !doRampsOverlap(copy, other)));

        return isClear ? copies : undefined;
      };
      let copies: Ramp[] | undefined;

      for (const candidate of boundary) {
        copies = fits(candidate, false) ?? fits(candidate, true);
        if (copies) {
          break;
        }
      }
      if (copies) {
        ramps.push(...copies);
        if (edge.isChoke) {
          chokes.push(...copies.map((copy) => copy.width));
        }
        images[edge.low].forEach((imageLow, image) => {
          placed.add(getEdgeKey(imageLow, images[edge.high][image]));
          widths.set(getEdgeKey(imageLow, images[edge.high][image]), copies![0].width);
        });
        isPlaced = true;
        break;
      }
    }
    if (!isPlaced) {
      images[edge.low].forEach((imageLow, image) => failed.add(getEdgeKey(imageLow, images[edge.high][image])));
    }
  }
  return failed;
};

const measureRiverRoom = (grid: PlanGrid, courses: readonly WaterCourse[]): Float32Array => {
  const wet = new Uint8Array(grid.width * grid.height);

  if (!courses.length) {
    return new Float32Array(wet.length).fill(1e9);
  }
  for (const course of courses) {
    for (const { point, halfWidth } of course.stations) {
      forEachInDisc(grid, point, halfWidth, (at) => (wet[at] = 1));
    }
  }
  return measureChamfer(wet, grid.width, grid.height, 1).map((distance) => distance * 10);
};

const isClearOfRivers = (grid: PlanGrid, riverRoom: Float32Array, ramp: Ramp): boolean => {
  const [dx, dy] = ramp.direction;

  return [-1, 0, 1].every((along) =>
    [-1, 0, 1].every((across) => {
      const [column, row] = grid.toSample(
        ramp.centre[0] + (dx * along * ramp.length) / 2 - (dy * across * ramp.width) / 2,
        ramp.centre[1] + (dy * along * ramp.length) / 2 + (dx * across * ramp.width) / 2,
      );
      const at = Math.round(row) * grid.width + Math.round(column);

      return !(at >= 0 && at < riverRoom.length) || riverRoom[at] > RIVER_CLEARANCE;
    }),
  );
};

const getRampDistance = (ramp: Ramp, [x, y]: readonly [number, number]): number => {
  const [dx, dy] = ramp.direction;
  const [px, py] = [x - ramp.centre[0], y - ramp.centre[1]];
  const along = Math.max(0, Math.abs(px * dx + py * dy) - ramp.length / 2);
  const across = Math.max(0, Math.abs(-px * dy + py * dx) - ramp.width / 2);

  return Math.hypot(along, across);
};

const getUphill = (grid: PlanGrid, terraces: TerraceGrid, [x, y]: WorldPoint, fallback: [number, number]): [number, number] => {
  const [column, row] = grid.toSample(x, y);
  let sumX = 0;
  let sumY = 0;
  const reach = 8;
  const here = (terraces.layers[Math.round(row) * grid.width + Math.round(column)] ?? 0) + 0.5;

  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const c = Math.round(column) + dx;
      const r = Math.round(row) + dy;

      if (c < 0 || r < 0 || c >= grid.width || r >= grid.height || dx * dx + dy * dy > reach * reach || (!dx && !dy)) {
        continue;
      }
      const sign = terraces.layers[r * grid.width + c] >= here ? 1 : -1;
      const distance = Math.hypot(dx, dy);

      sumX += (sign * dx) / distance;
      sumY += (sign * dy) / distance;
    }
  }
  const [vx, vy] = Math.hypot(sumX, sumY) > 1 ? [sumX, sumY] : fallback;
  const length = Math.hypot(vx, vy) || 1;

  return [vx / length, vy / length];
};

interface RimSample {
  point: WorldPoint;
  layer: number;
}

const listRimSamples = (grid: PlanGrid, labels: Int32Array, terraces: TerraceGrid): Map<number, RimSample[]> => {
  const found = new Map<number, RimSample[]>();

  for (let row = grid.border; row < grid.height - grid.border - 1; row++) {
    for (let column = grid.border; column < grid.width - grid.border - 1; column++) {
      const at = row * grid.width + column;

      for (const next of [at + 1, at + grid.width]) {
        if (terraces.layers[at] === terraces.layers[next]) {
          continue;
        }
        const [low, high] = terraces.layers[at] < terraces.layers[next] ? [at, next] : [next, at];
        const key = labels[low] * 65536 + labels[high];
        const list = found.get(key) ?? [];

        list.push({ point: grid.toWorld(next === at + 1 ? column + 0.5 : column, next === at + 1 ? row : row + 0.5), layer: terraces.layers[high] });
        found.set(key, list);
      }
    }
  }
  return found;
};

const copyRamp = (anchors: LayoutAnchors, ramp: Ramp): Ramp[] => {
  const centres = anchors.getImages(...ramp.centre);
  const ahead = anchors.getImages(ramp.centre[0] + ramp.direction[0] * 10, ramp.centre[1] + ramp.direction[1] * 10);

  return centres
    .map((centre, at): Ramp => {
      const [dx, dy] = [ahead[at][0] - centre[0], ahead[at][1] - centre[1]];
      const length = Math.hypot(dx, dy) || 1;

      return { ...ramp, centre, direction: [dx / length, dy / length] };
    })
    .filter((copy, at, all) => all.findIndex((other) => Math.hypot(other.centre[0] - copy.centre[0], other.centre[1] - copy.centre[1]) < 1) === at);
};
