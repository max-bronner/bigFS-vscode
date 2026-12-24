import { CELL_SIZE } from '../../../formats/map/mapGround';
import type { RegionRole } from '../archetypes/archetypeTypes';
import type { ResolvedSettings } from '../generationSettings';
import type { RolePlan } from './growRoles';
import { getRoomRadius, type TerraceGrid } from './layTerraces';
import type { CrossingPlan } from './planCrossings';
import { forEachInDisc, forEachInRamp } from './planTerraces';
import { measureChamfer, type PlanGrid } from './planGrid';
import type { LayerPlan } from './planLayers';
import type { Place, PlaceKind } from './planLayoutGraph';
import type { FarmZone } from '../farmZones';
import type { RegionGraph } from './planRegions';
import type { RoutePlan } from './planRoutes';
import type { WaterPlan } from './planWater';

export const SITE_RADIUS = 130;

const LEAST_ROOM = 50;

const WATER_ROOM = 60;

const SITE_GAP = 500;

const CREEPS_PER_PLAYER = 1.5;
const MAX_CAPTURES = 15;
const MAX_CREEPS = 12;

const CREEP_ROLES: readonly RegionRole[] = ['flank', 'highland', 'open'];

export interface SiteInput {
  settings: ResolvedSettings;
  rules: { castleRadius: number; farmRadius: number };
  grid: PlanGrid;
  farms: readonly FarmZone[];
  graph: RegionGraph;
  roles: RolePlan;
  layers: LayerPlan;
  water: WaterPlan;
  terraces: TerraceGrid;
  routes: RoutePlan;
  crossings: CrossingPlan;
}

interface Candidate {
  kind: PlaceKind;
  region: number;
  at: number;
  room: number;
  isOnRoute: boolean;
}

export const planSites = (input: SiteInput): Place[] => {
  const { settings, rules, grid, graph, roles, layers, routes, farms } = input;

  if (settings.players < 2) {
    return [];
  }
  const room = measureSiteRoom(input);
  const roomiest = graph.regions.map(() => ({ at: -1, room: 0 }));

  graph.labels.forEach((label, at) => {
    if (label >= 0 && label < roomiest.length && room[at] > roomiest[label].room) {
      roomiest[label] = { at, room: room[at] };
    }
  });
  const unreached = new Set(routes.unreached);
  const routed = new Set(routes.routes.flatMap((route) => route.regions.slice(1, -1)));
  const orbitKey = (region: number) => Math.min(...graph.images[region]);
  const listGroups = (isMember: (region: number) => boolean): number[][] => {
    const grouped = new Uint8Array(graph.regions.length);
    const groups: number[][] = [];

    graph.regions.forEach((_, first) => {
      if (grouped[first] || !isMember(first)) {
        return;
      }
      const group = [first];

      grouped[first] = 1;
      for (let at = 0; at < group.length; at++) {
        for (const next of graph.regions[group[at]].neighbours) {
          const isAlike = roles.roles[next] === roles.roles[first] && roles.owners[next] === roles.owners[first] && layers.layers[next] === layers.layers[first];

          if (!grouped[next] && isMember(next) && isAlike) {
            grouped[next] = 1;
            group.push(next);
          }
        }
      }
      groups.push(group);
    });
    return groups;
  };
  const pickCandidate = (kind: PlaceKind, group: readonly number[]): Candidate | undefined => {
    const [region] = group
      .filter((each) => roomiest[each].room >= LEAST_ROOM)
      .sort((a, b) => Math.round(roomiest[b].room / CELL_SIZE) - Math.round(roomiest[a].room / CELL_SIZE) || orbitKey(a) - orbitKey(b));

    return region === undefined ? undefined : { kind, region, at: roomiest[region].at, room: roomiest[region].room, isOnRoute: group.some((each) => routed.has(each)) };
  };
  const isReached = (region: number) => !unreached.has(region) && roles.roles[region] !== 'wild' && roles.roles[region] !== 'water';
  const byRoom = (a: Candidate, b: Candidate) => Math.round(b.room / CELL_SIZE) - Math.round(a.room / CELL_SIZE) || orbitKey(a.region) - orbitKey(b.region);
  const captures = [
    ...listGroups((region) => roles.roles[region] === 'expansion').map((group) => pickCandidate('expansion', group)),
    ...listGroups((region) => roles.roles[region] === 'contested').map((group) => pickCandidate('centre', group)),
  ]
    .filter((candidate) => candidate !== undefined)
    .sort((a, b) => (a.kind === b.kind ? byRoom(a, b) : a.kind === 'expansion' ? -1 : 1));
  const creeps = listGroups((region) => CREEP_ROLES.includes(roles.roles[region]) && isReached(region))
    .map((group) => pickCandidate('creep', group))
    .filter((candidate) => candidate !== undefined)
    .sort((a, b) => Number(a.isOnRoute) - Number(b.isOnRoute) || byRoom(a, b));
  const farmRoom = getRoomRadius(rules.castleRadius, rules.farmRadius);
  const sites: Place[] = [];
  const isClear = ([x, y]: readonly [number, number]) =>
    roles.starts.every(([sx, sy]) => Math.hypot(x - sx, y - sy) >= farmRoom) &&
    farms.every(({ centre, radius }) => Math.hypot(x - centre[0], y - centre[1]) >= radius + SITE_RADIUS) &&
    sites.every(({ point }) => Math.hypot(x - point[0], y - point[1]) >= SITE_GAP);
  const creepCount = Math.min(MAX_CREEPS, Math.round(settings.players * CREEPS_PER_PLAYER));

  const toPoint = ({ at }: Candidate) => grid.toWorld(at % grid.width, Math.floor(at / grid.width));
  const add = (candidate: Candidate, point: [number, number]) =>
    sites.push({ kind: candidate.kind, point, radius: SITE_RADIUS, owner: candidate.kind === 'expansion' ? roles.owners[candidate.region] : -1 });
  const expansions = captures.filter(({ kind }) => kind === 'expansion');
  const middles = shareOut(captures.filter(({ kind }) => kind !== 'expansion'), roles.starts, toPoint);

  for (const candidate of [...expansions, ...middles]) {
    const point = toPoint(candidate);

    if (sites.length < MAX_CAPTURES && isClear(point)) {
      add(candidate, point);
    }
  }
  let lairs = 0;

  for (const candidate of shareOut(creeps, roles.starts, toPoint)) {
    const point = toPoint(candidate);

    if (lairs < creepCount && isClear(point)) {
      add(candidate, point);
      lairs++;
    }
  }
  return sites;
};

const BETWEEN = 1.2;

export const shareOut = <T>(candidates: readonly T[], starts: readonly (readonly [number, number])[], toPoint: (candidate: T) => readonly [number, number]): T[] => {
  const measured = candidates.map((candidate) => {
    const [x, y] = toPoint(candidate);
    const distances = starts.map(([sx, sy]) => Math.hypot(x - sx, y - sy));
    const [near = 0, next = Infinity] = [...distances].sort((a, b) => a - b);

    return { candidate, side: distances.indexOf(near), near, isBetween: next <= near * BETWEEN };
  });
  const usual = measured.map(({ near }) => near).sort((a, b) => a - b)[measured.length >> 1] ?? 0;
  const byUsual = (a: { near: number }, b: { near: number }) => Math.abs(a.near - usual) - Math.abs(b.near - usual);
  const sides = starts.map((_, side) => measured.filter((each) => each.side === side && !each.isBetween).sort(byUsual));
  const between = measured.filter(({ isBetween }) => isBetween);
  const shared: T[] = [];

  while (shared.length < measured.length) {
    for (const own of [...sides, between]) {
      const next = own.shift();

      if (next) {
        shared.push(next.candidate);
      }
    }
  }
  return shared;
};

export const measureSiteRoom = (input: SiteInput): Float32Array => {
  const { grid, graph, roles, terraces, water, crossings, routes } = input;
  const { width, height, border } = grid;
  const open = new Uint8Array(width * height);

  for (let row = border; row < height - border; row++) {
    for (let column = border; column < width - border; column++) {
      const at = row * width + column;
      const layer = terraces.layers[at];
      const isRim = terraces.layers[at + 1] !== layer || terraces.layers[at - 1] !== layer || terraces.layers[at + width] !== layer || terraces.layers[at - width] !== layer;
      const role = roles.roles[graph.labels[at]];

      open[at] = isRim || terraces.wild[at] || terraces.merged[at] || role === 'water' || role === 'wild' || role === 'base' ? 0 : 1;
    }
  }
  for (const course of water.courses) {
    for (const { point, halfWidth } of course.stations) {
      forEachInDisc(grid, point, halfWidth + WATER_ROOM, (at) => (open[at] = 0));
    }
  }
  for (const pond of [...crossings.ponds, ...water.pools]) {
    forEachInDisc(grid, pond.centre, pond.radius * 1.3 + WATER_ROOM, (at) => (open[at] = 0));
  }
  for (const ramp of routes.ramps) {
    forEachInRamp(grid, ramp, 0, (at) => (open[at] = 0));
  }
  return measureChamfer(open, width, height, 0).map((distance) => distance * CELL_SIZE);
};
