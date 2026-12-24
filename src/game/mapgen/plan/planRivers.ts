import { CELL_SIZE } from '../../../formats/map/mapGround';
import type { LayoutAnchors, WorldPoint } from '../layoutAnchors';
import { createRandom, getFractalNoise, type Random } from '../noise';
import type { LakeForm, RegionRole, RiverForm, RiverKind } from '../archetypes/archetypeTypes';
import type { ResolvedSettings } from '../generationSettings';
import { smoothLine } from '../smoothLine';
import { findRegionWay } from './findRegionWay';
import type { RolePlan } from './growRoles';
import { planLake, type PlannedLake } from './planLake';
import type { PlanGrid } from './planGrid';
import type { RegionGraph } from './planRegions';
import { findOutsidePoint, MEETING_LAKE_RADIUS, resampleLine, toLevel, type WaterPlan } from './planWater';
import { STATION_STEP, toStations } from './planWaterCourses';
import { getWidthShare, windLine } from './shapeCourse';

const NODE = 60;

const FORM_WIDTHS: Partial<Record<RiverForm, [number, number]>> = { brook: [40, 62], gorge: [90, 170], broad: [270, 430], braided: [290, 470] };
const FORM_BENDS: Record<RiverForm, [number, number]> = { brook: [80, 330], winding: [240, 560], gorge: [70, 520], broad: [120, 900], braided: [70, 1000] };
const FORM_WIDTH_SHARE = 0.115;

const WIDTHS: Record<Exclude<RiverKind, 'none'>, [number, number]> = { narrow: [62, 125], wide: [200, 380], delta: [110, 320] };
const MOST_WIDTH_SHARE = 0.085;

const CLEARANCES = [820, 660, 520, 430];
const CLEARANCE_FADE = 420;
const CROWDING_COST = 3;
const CLEAR_SHARE = 0.4;

const ROLE_COSTS: Partial<Record<RegionRole, number>> = { base: 5, expansion: 2.5, contested: 0.5, wild: 0.6 };
const NOISE_COST = 5;
const NOISE_SCALE = 620;
const EDGE_COST = 9;
const EDGE_STRIP = 620;
const INSIDE = 330;
const INSIDE_SHARE = 0.6;
const SHORE_COST = 9;
const SHORE_NODES = 9;
const SOURCE_NODES = 8;

const CROSSING_REACHES = [0.85, 0.7];
const MOUTH_REACHES = [0.6, 0.42, 0.28];

const TRIES = 10;

const GROWTH: [number, number] = [0.78, 1.15];
const SWAY = 0.2;

const ESTUARY_WIDENING = 1.1;
const ESTUARY_STATIONS = 14;

const TIDAL_STATIONS = 12;

const DELTA_BENDS: [number, number] = [130, 640];
const ARM_BENDS: [number, number] = [38, 330];

const INTO_SEA = 460;

const DELTA_REACH = 560;
const MOST_DELTA_SHARE = 0.36;
const DELTA_SPREAD: [number, number] = [0.95, 1.5];
const ARM_WIDTHS: [number, number] = [0.42, 0.68];
const LEAST_ARM = 72;
const ARMS_APART = 380;
const ARM_GAP = 420;

const LEAST_ISLAND = 110;
const LEAST_CLEAR = 0.45;
const LEAST_NODES = 6;
const DELTA_TRIES = 3;

const FED_LAKES: ReadonlySet<LakeForm> = new Set(['large', 'isle']);

const LAKE_ROOM = 260;

const CONFLUENCE: [number, number] = [0.3, 0.72];
const TRIBUTARY_REACHES = [0.42, 0.3];
const TRIBUTARY_SHARE = 0.62;

const UPPER_RUN = 0.25;

const GORGE: [number, number] = [0.3, 0.72];
const GORGE_WALL = 300;
const GORGE_FROM_START = 900;

const RIVERS_APART = 800;
const TWO_RIVERS_SIZE = 3300;
const SECOND_RIVER = 0.45;

const REGION_SHARE = 0.4;
const REGION_BANK = 40;

export interface RiverInput {
  grid: PlanGrid;
  graph: RegionGraph;
  anchors: LayoutAnchors;
  roles: RolePlan;
  settings: ResolvedSettings;
  seed: number;
}

interface Lattice {
  nodes: { point: WorldPoint; neighbours: number[] }[];
  roles: (RegionRole | undefined)[];
  isSea: Uint8Array;
  isEdge: Uint8Array;
  fromStart: Float32Array;
  noise: Float32Array;
  findNode: (point: WorldPoint) => number;
}

const createLattice = ({ grid, graph, anchors, roles, seed }: RiverInput, seas: ReadonlySet<number>): Lattice => {
  const [width, height] = anchors.size;
  const columns = Math.floor(width / NODE) + 1;
  const rows = Math.floor(height / NODE) + 1;
  const count = columns * rows;
  const lattice: Lattice = {
    nodes: [],
    roles: [],
    isSea: new Uint8Array(count),
    isEdge: new Uint8Array(count),
    fromStart: new Float32Array(count),
    noise: new Float32Array(count),
    findNode: ([x, y]) => Math.min(rows - 1, Math.max(0, Math.round(y / NODE))) * columns + Math.min(columns - 1, Math.max(0, Math.round(x / NODE))),
  };

  for (let at = 0; at < count; at++) {
    const column = at % columns;
    const row = (at - column) / columns;
    const point: WorldPoint = [column * NODE, row * NODE];
    const [c, r] = grid.toSample(...point);
    const region = graph.labels[Math.min(grid.height - 1, Math.round(r)) * grid.width + Math.min(grid.width - 1, Math.round(c))];
    const neighbours: number[] = [];

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if ((dx || dy) && column + dx >= 0 && column + dx < columns && row + dy >= 0 && row + dy < rows) {
          neighbours.push(at + dy * columns + dx);
        }
      }
    }
    lattice.nodes.push({ point, neighbours });
    lattice.roles.push(roles.roles[region]);
    lattice.isSea[at] = seas.has(region) ? 1 : 0;
    lattice.isEdge[at] = !column || !row || column === columns - 1 || row === rows - 1 ? 1 : 0;
    lattice.fromStart[at] = Math.min(1e6, ...roles.starts.map(([x, y]) => Math.hypot(x - point[0], y - point[1])));
    lattice.noise[at] = Math.min(1, Math.max(0, 0.5 + (getFractalNoise(...point, NOISE_SCALE, seed ^ 0x71e4, 2) - 0.5) * 2));
  }
  return lattice;
};

const getDistance = ([ax, ay]: WorldPoint, [bx, by]: WorldPoint): number => Math.hypot(bx - ax, by - ay);

interface RiverLine {
  points: WorldPoint[];
  halfWidth: number;
  isToSea: boolean;
  isToLake?: boolean;
  arms: { points: WorldPoint[]; halfWidth: number }[];
  isTributary?: boolean;
  form: RiverForm;
}

const findRivers = (input: RiverInput, lattice: Lattice, lakes: readonly Pick<PlannedLake, 'centres' | 'radius'>[], random: Random): RiverLine[] => {
  const { grid, anchors, settings } = input;
  const { nodes, isSea, isEdge, fromStart } = lattice;
  const shorter = Math.min(...anchors.size);
  const hasSea = isSea.some((value) => value);
  const isSymmetric = anchors.imageKind !== 'none';
  const isByLake = (node: number) => lakes.some((lake) => lake.centres.some((centre) => getDistance(centre, nodes[node].point) < lake.radius * 1.25 + LAKE_ROOM));
  const laid: RiverLine[] = [];
  const getForm = (): RiverForm => (laid.length ? 'winding' : settings.riverForm);
  const clearances = random.next() < CLEAR_SHARE ? CLEARANCES : [...CLEARANCES.slice(1), CLEARANCES[0]];
  const between = ([low, high]: readonly [number, number], share = random.next()) => low + (high - low) * share;
  const isHome = (node: number) => !isSymmetric || anchors.isCanonical(...nodes[node].point);

  const createStepCost = (clearance: number, extra: (node: number) => number = () => 0) => {
    return (from: number, to: number): number => {
      if (fromStart[to] < clearance || !isHome(to)) {
        return Infinity;
      }
      const [x, y] = nodes[to].point;
      const toEdge = Math.min(x, y, anchors.size[0] - x, anchors.size[1] - y);
      const crowding = Math.max(0, 1 - (fromStart[to] - clearance) / CLEARANCE_FADE);
      const role = lattice.roles[to] ?? 'open';
      const roleCost = getForm() === 'gorge' ? (role === 'wild' ? 0 : 1.5 + (ROLE_COSTS[role] ?? 0)) : (ROLE_COSTS[role] ?? 0);
      const cost = 1 + roleCost + lattice.noise[to] * NOISE_COST + crowding * CROWDING_COST + Math.max(0, 1 - toEdge / EDGE_STRIP) * EDGE_COST + extra(to);

      return getDistance(nodes[from].point, nodes[to].point) * cost;
    };
  };
  const wantsRoom = (clearance: number) => (node: number) => fromStart[node] >= clearance && isHome(node) && laid.every((river) => [river, ...river.arms].every(({ points }) => points.every((point) => getDistance(point, nodes[node].point) > RIVERS_APART)));
  const findWays = function* (ends: readonly number[], reaches: readonly number[], isTarget: (node: number) => boolean, stepCost: (from: number, to: number) => number): Generator<number[]> {
    const ground = new Int32Array(nodes.length);
    let label = 0;

    for (const end of ends) {
      if (ground[end]) {
        continue;
      }
      const joined = [end];

      ground[end] = ++label;
      for (let at = 0; at < joined.length; at++) {
        for (const next of nodes[joined[at]].neighbours) {
          if (!ground[next] && stepCost(joined[at], next) < Infinity) {
            ground[next] = label;
            joined.push(next);
          }
        }
      }
    }
    const targets = nodes.map((_, at) => at).filter((at) => ground[at] && isTarget(at));

    for (const reach of reaches) {
      for (const end of ends) {
        const isFar = (node: number) => getDistance(nodes[node].point, nodes[end].point) >= reach * shorter;
        const wanted = new Set(targets.filter((node) => ground[node] === ground[end] && isFar(node)));
        const way = wanted.size ? findRegionWay(nodes, end, (node) => wanted.has(node), stepCost) : undefined;

        if (way && way.filter(isInside).length >= way.length * INSIDE_SHARE) {
          yield way;
        }
      }
    }
  };
  const isInside = (node: number) => {
    const [x, y] = nodes[node].point;

    return Math.min(x, y, anchors.size[0] - x, anchors.size[1] - y) > INSIDE;
  };
  const isByMountain = (node: number) => [node, ...nodes[node].neighbours].some((near) => nodes[near].neighbours.some((each) => lattice.roles[each] === 'wild'));
  const drawEnds = (candidates: readonly number[]) =>
    candidates
      .map((node) => ({ node, luck: random.next() + Math.min(1, fromStart[node] / 1500) * 0.5 }))
      .sort((a, b) => b.luck - a.luck)
      .slice(0, TRIES)
      .map(({ node }) => node);
  const toLine = (way: readonly number[], [reach, bend]: readonly [number, number], clearance: number, ends: { before?: WorldPoint[]; after?: WorldPoint[] } = {}): WorldPoint[] => {
    const corners = way.filter((_, at) => at === 0 || at === way.length - 1 || (at % 3 === 0 && way.length - 1 - at > 1)).map((node) => nodes[node].point);
    const line = resampleLine(smoothLine([...(ends.before ?? []), ...corners, ...(ends.after ?? [])], 3));

    return windLine(line, random.nextUint32(), reach, bend, (_, moved) => input.roles.starts.every((start) => getDistance(start, moved) >= clearance));
  };
  const runOffMap = (node: number) => [findOutsidePoint(anchors.size, grid.border, nodes[node].point)];
  const width = (kind: Exclude<RiverKind, 'none'>, share?: number) => {
    const own = kind === 'delta' ? undefined : FORM_WIDTHS[getForm()];
    const range = own ?? WIDTHS[kind];

    return Math.min(between(range, share), Math.max(range[0] * (own ? 0.75 : 1), shorter * (own ? FORM_WIDTH_SHARE : MOST_WIDTH_SHARE))) / 2;
  };

  const depths = new Float32Array(nodes.length);
  const inland = new Float32Array(nodes.length).fill(1e6);

  const countSteps = (from: (node: number) => boolean, steps: Float32Array) => {
    let front = nodes.map((_, at) => at).filter(from);
    const seen = Uint8Array.from(nodes, (_, at) => (from(at) ? 1 : 0));

    for (let step = 1; front.length; step++) {
      front = [...new Set(front.flatMap((at) => nodes[at].neighbours.filter((next) => !seen[next])))];
      front.forEach((at) => {
        seen[at] = 1;
        steps[at] = step;
      });
    }
  };

  if (hasSea) {
    countSteps((node) => !isSea[node], depths);
    countSteps((node) => isSea[node] === 1, inland);
  }
  const runOutToSea = (from: number): WorldPoint[] => {
    const way: WorldPoint[] = [];

    for (let node = from, steps = 0; steps * NODE < INTO_SEA; steps++) {
      const next = nodes[node].neighbours.reduce((best, each) => (depths[each] > depths[best] ? each : best), node);

      if (next === node) {
        break;
      }
      node = next;
      way.push(nodes[node].point);
    }
    return way.filter((_, at) => at % 3 === 2 || at === way.length - 1);
  };

  const findToSea = (kind: Exclude<RiverKind, 'none'>): RiverLine | undefined => {
    const bends = kind === 'delta' ? DELTA_BENDS : FORM_BENDS[getForm()];
    const size = random.next();
    const halfWidth = width(kind, kind === 'delta' ? size : undefined);

    for (const room of clearances) {
      const clearance = room + halfWidth;
      const hasRoom = wantsRoom(clearance);
      const stepCost = createStepCost(clearance, (node) => (isSea[node] || isByLake(node) ? Infinity : Math.max(0, 1 - inland[node] / SHORE_NODES) * SHORE_COST));
      const mouths = drawEnds(nodes.map((_, at) => at).filter((at) => inland[at] === 1 && !isEdge[at] && !isByMountain(at) && hasRoom(at)));
      const isSource = (node: number) => isEdge[node] === 1 && inland[node] >= SOURCE_NODES && inland[node] < 1e6 && hasRoom(node);
      let tries = 0;

      for (const back of findWays(mouths, MOUTH_REACHES, isSource, stepCost)) {
        const way = back.reverse();
        const before = runOffMap(way[0]);

        if (kind !== 'delta') {
          return { points: toLine(way, bends, clearance, { before, after: runOutToSea(way[way.length - 1]) }), halfWidth, isToSea: true, arms: [], form: getForm() };
        }
        const wanted = DELTA_REACH + Math.max(0, shorter * MOST_DELTA_SHARE - DELTA_REACH) * size;
        const reach = Math.min(way.length - 1 - LEAST_NODES, Math.max(LEAST_NODES, Math.round(wanted / (NODE * 1.15))));
        const arms = reach >= LEAST_NODES ? findArms(way, way.length - 1 - reach, halfWidth, size, room) : [];

        if (arms.length >= 2) {
          return { points: toLine(way.slice(0, way.length - reach), bends, clearance, { before }), halfWidth, isToSea: true, arms, form: 'winding' };
        }
        if (++tries >= DELTA_TRIES) {
          break;
        }
      }
    }
    return kind === 'delta' ? findToSea(size > 0.5 ? 'wide' : 'narrow') : undefined;
  };

  const findArms = (way: readonly number[], apexAt: number, riverHalfWidth: number, size: number, room: number): RiverLine['arms'] => {
    const apex = way[apexAt];
    const mouth = way[way.length - 1];
    const [ax, ay] = nodes[apex].point;
    const reach = getDistance(nodes[apex].point, nodes[mouth].point);
    const heading = Math.atan2(nodes[mouth].point[1] - ay, nodes[mouth].point[0] - ax);
    const count = size > 0.7 ? 4 : size > 0.3 ? 3 : 2;
    const spread = reach * between(DELTA_SPREAD);
    const widths = Array.from({ length: count }, () => Math.max(LEAST_ARM / 2, riverHalfWidth * between(ARM_WIDTHS)));
    const ways: number[][] = [way.slice(apexAt)];
    const first = Math.floor(random.next() * count);

    for (const slot of Array.from({ length: count }, (_, at) => at).filter((at) => at !== first)) {
      const across = ((slot - first) / (count - 1)) * spread * between([0.85, 1.15]);
      const aim: WorldPoint = [ax + Math.cos(heading) * reach - Math.sin(heading) * across, ay + Math.sin(heading) * reach + Math.cos(heading) * across];
      const used = ways.flat().filter((node) => getDistance(nodes[node].point, nodes[apex].point) > 200).map((node) => nodes[node].point);
      const nearest = (point: WorldPoint) => Math.min(Infinity, ...used.map((each) => getDistance(each, point)));
      const stepCost = createStepCost(room + widths[slot], (node) => (isByLake(node) ? Infinity : Math.max(0, 1 - nearest(nodes[node].point) / ARM_GAP) * 14));
      const ends = nodes
        .map((_, at) => at)
        .filter((at) => isSea[at] && depths[at] === 1 && getDistance(nodes[at].point, aim) < reach * 0.75 && ways.every((other) => getDistance(nodes[other[other.length - 1]].point, nodes[at].point) >= ARMS_APART))
        .sort((a, b) => getDistance(nodes[a].point, aim) - getDistance(nodes[b].point, aim))
        .slice(0, 6);
      const targets = new Set(ends);
      const found = targets.size ? findRegionWay(nodes, apex, (node) => targets.has(node), (from, to) => (isSea[to] && !targets.has(to) ? Infinity : stepCost(from, to))) : undefined;

      if (found && found.length * NODE < reach * 2.6) {
        ways.push(found);
      }
    }
    const arms = ways.map((arm, at) => ({ points: toLine(arm, ARM_BENDS, room + widths[at], { after: runOutToSea(arm[arm.length - 1]) }), halfWidth: widths[at] }));

    return arms.filter((arm, at) => {
      const isClear = (point: WorldPoint) => arms.slice(0, at).every((other) => other.points.every((each) => getDistance(each, point) > arm.halfWidth + other.halfWidth + LEAST_ISLAND));

      return !at || arm.points.filter(isClear).length >= arm.points.length * LEAST_CLEAR;
    });
  };

  const findToLake = (kind: Exclude<RiverKind, 'none'>): RiverLine | undefined => {
    const bends = kind === 'delta' ? DELTA_BENDS : FORM_BENDS[getForm()];
    const halfWidth = width(kind);
    const middles = new Set(lakes[0].centres.map(lattice.findNode).filter(isHome));

    for (const room of clearances) {
      const clearance = room + halfWidth;
      const sources = drawEnds(nodes.map((_, at) => at).filter((at) => isEdge[at] && wantsRoom(clearance)(at)));

      for (const way of findWays(sources, MOUTH_REACHES, (node) => middles.has(node), createStepCost(clearance))) {
        return { points: toLine(way, bends, clearance, { before: runOffMap(way[0]) }), halfWidth, isToSea: false, isToLake: true, arms: [], form: getForm() };
      }
    }
    return undefined;
  };

  const findAcross = (kind: Exclude<RiverKind, 'none'>): RiverLine | undefined => {
    const bends = kind === 'delta' ? DELTA_BENDS : FORM_BENDS[getForm()];
    const halfWidth = width(kind);
    const middle = lattice.findNode(anchors.imageCentre);
    const isMeeting = (node: number) => (anchors.imageKind === 'rotation' ? node === middle : !isEdge[node] && anchors.getImages(...nodes[node].point).every((image) => getDistance(image, nodes[node].point) < NODE * 1.6));

    for (const room of clearances) {
      const clearance = room + halfWidth;
      const hasRoom = wantsRoom(clearance);
      const landCost = createStepCost(clearance, (node) => (isByLake(node) ? Infinity : 0));
      const stepCost = (from: number, to: number) => (isSymmetric && isMeeting(to) && fromStart[to] >= clearance ? getDistance(nodes[from].point, nodes[to].point) : landCost(from, to));
      const sources = drawEnds(nodes.map((_, at) => at).filter((at) => isEdge[at] && hasRoom(at)));

      for (const way of findWays(sources, isSymmetric ? [0.3] : CROSSING_REACHES, (node) => (isSymmetric ? isMeeting(node) : isEdge[node] === 1 && hasRoom(node)), stepCost)) {
        return { points: toLine(way, bends, clearance, { before: runOffMap(way[0]), after: isSymmetric ? [] : runOffMap(way[way.length - 1]) }), halfWidth, isToSea: false, arms: [], form: getForm() };
      }
    }
    return undefined;
  };

  const findTributary = (main: RiverLine): RiverLine | undefined => {
    const last = main.points.length - 1;
    const joins = new Map(main.points.slice(Math.round(last * CONFLUENCE[0]), Math.round(last * CONFLUENCE[1])).map((point) => [lattice.findNode(point), point]));
    const halfWidth = Math.min(width('narrow'), main.halfWidth * TRIBUTARY_SHARE);
    const isOnMain = new Set(main.points.map(lattice.findNode));
    const crowding = nodes.map(({ point }) => Math.max(0, 1 - Math.min(...main.points.map((each) => getDistance(each, point))) / RIVERS_APART));

    for (const room of clearances) {
      const clearance = room + halfWidth;
      const landCost = createStepCost(clearance, (node) => (isSea[node] || isByLake(node) || isOnMain.has(node) ? Infinity : crowding[node] * SHORE_COST));
      const stepCost = (from: number, to: number) => (joins.has(to) && fromStart[to] >= clearance ? getDistance(nodes[from].point, nodes[to].point) : landCost(from, to));
      const sources = drawEnds(nodes.map((_, at) => at).filter((at) => isEdge[at] && (!hasSea || inland[at] >= SOURCE_NODES) && wantsRoom(clearance)(at)));

      for (const way of findWays(sources, TRIBUTARY_REACHES, (node) => joins.has(node), stepCost)) {
        return { points: toLine(way, FORM_BENDS.brook, clearance, { before: runOffMap(way[0]), after: [joins.get(way[way.length - 1])!] }), halfWidth, isToSea: main.isToSea, arms: [], isTributary: true, form: 'winding' };
      }
    }
    return undefined;
  };

  if (settings.river === 'none') {
    return laid;
  }
  const first = hasSea ? findToSea(settings.river) : lakes.length && (!settings.lake || (FED_LAKES.has(settings.lakeForm) && random.next() < 0.5)) ? (findToLake(settings.river) ?? findAcross(settings.river)) : findAcross(settings.river);

  if (first) {
    laid.push(first);
    const tributary = settings.hasConfluence && !isSymmetric ? findTributary(first) : undefined;

    if (tributary) {
      laid.push(tributary);
    } else if (hasSea && !isSymmetric && shorter >= TWO_RIVERS_SIZE && random.next() < SECOND_RIVER) {
      const second = findToSea('narrow');

      if (second) {
        laid.push(second);
      }
    }
  }
  return laid;
};

const listRegionLakes = ({ regions }: RegionGraph, water: WaterPlan): Pick<PlannedLake, 'centres' | 'radius'>[] =>
  water.lakes.map((lake) => {
    const area = lake.regions.reduce((sum, region) => sum + regions[region].samples, 0);
    const mean = (axis: 0 | 1) => lake.regions.reduce((sum, region) => sum + (regions[region].centre[axis] * regions[region].samples) / Math.max(1, area), 0);

    return { centres: [[mean(0), mean(1)]], radius: Math.sqrt(area / Math.PI) * CELL_SIZE * 0.8 };
  });

const copyLine = (points: readonly WorldPoint[], halfWidth: number, anchors: LayoutAnchors, mayMeet: boolean): WorldPoint[][] | undefined => {
  const images = points.map((point) => anchors.getImages(...point));
  const copies = images[0].map((_, image) => images.map((each) => each[image]));
  const isCrowded = copies.slice(1).some((copy) => copy.some((point) => copies[0].some((other) => getDistance(point, other) < 2 * halfWidth + 200)));

  return !mayMeet && isCrowded ? undefined : copies;
};

export const layRivers = (input: RiverInput, water: WaterPlan): RolePlan => {
  const { grid, graph, anchors, roles, settings, seed } = input;
  const nextRoles: RegionRole[] = [...roles.roles];
  const owners = [...roles.owners];
  const random = createRandom(seed, 0x51ce);
  const valley = toLevel(0);
  const seaLevel = valley - 1;
  const lakes: PlannedLake[] = [];
  const startRegions = new Set(roles.startRegions);
  const hold = (region: number) =>
    graph.images[region].forEach((image) => {
      if (!startRegions.has(image) && !water.seas.includes(image)) {
        nextRoles[image] = 'water';
        owners[image] = -1;
      }
    });

  const layLakes = (forms: readonly LakeForm[]) =>
    forms.forEach((form) => {
      const lake = planLake({ grid, graph, anchors, roles: { ...roles, roles: nextRoles, owners }, seas: water.seas, courses: water.courses, others: lakes, seed }, form);

      if (!lake) {
        return;
      }
      lakes.push(lake);
      lake.regions.forEach(hold);
      water.pools.push(...lake.pools.map((pool) => ({ ...pool, layer: valley })));
      for (const { points, halfWidth } of lake.streams) {
        const line = resampleLine(points);

        water.courses.push({ kind: 'stream', stations: toStations(line, () => halfWidth), endsInLake: false });
        water.courseLevels.push(line.map(() => valley));
      }
    });
  const lakeForms = settings.lake ? [settings.lakeForm, ...(settings.secondLakeForm ? [settings.secondLakeForm] : [])] : [];

  layLakes(lakeForms.filter((form) => form !== 'oxbow'));
  const seas = new Set(water.seas);
  const regionAt = ([x, y]: WorldPoint) => {
    const [column, row] = grid.toSample(x, y);

    return graph.labels[Math.min(grid.height - 1, Math.max(0, Math.round(row))) * grid.width + Math.min(grid.width - 1, Math.max(0, Math.round(column)))];
  };
  const isInPlay = (point: WorldPoint) => grid.getEdgeDistance(...point) >= 0;
  const rivers = settings.river === 'none' ? [] : findRivers({ ...input, roles: { ...roles, roles: nextRoles, owners } }, createLattice({ ...input, roles: { ...roles, roles: nextRoles, owners } }, seas), [...lakes, ...listRegionLakes(graph, water)], random);
  const isOnLand = settings.coast === 'cliffs' && settings.river === 'narrow';
  const covered = new Map<number, number>();

  const lay = (points: readonly WorldPoint[], halfWidth: number, kind: { isToSea: boolean; isToLake?: boolean; isArm?: boolean; isTributary?: boolean; form?: RiverForm }): void => {
    const last = points.length - 1;
    const shore = kind.isToSea && !kind.isTributary ? points.findIndex((point, at) => at > last / 3 && seas.has(regionAt(point))) : -1;
    const widthSeed = random.nextUint32();
    const stations = toStations(points, (at) => {
      const mouth = shore < 0 ? 0 : Math.min(1, Math.max(0, 1 - (shore - at) / ESTUARY_STATIONS));

      return halfWidth * getWidthShare(at * STATION_STEP, at / Math.max(1, last), kind.isArm ? [1, 1.1] : GROWTH, SWAY, widthSeed) * (isOnLand ? 1 : 1 + ESTUARY_WIDENING * mouth * mouth * (kind.isArm ? 0.6 : 1));
    });
    const own = kind.isToSea && !isOnLand ? seaLevel : valley;
    const isInGorge = (at: number) => !isInPlay(points[at]) || roles.roles[regionAt(points[at])] === 'wild';
    const levels = points.map((_, at) => (kind.isToSea && shore >= 0 && at >= shore ? seaLevel : own));

    if (!kind.isArm) {
      const top = water.levels.length - 1;

      for (let at = 0; at < last * UPPER_RUN && isInGorge(at); at++) {
        levels[at] = Math.min(top, own + 1);
      }
      if (!kind.isToSea && !kind.isToLake && !kind.isTributary) {
        for (let at = last; at > last / 2 && isInGorge(at); at--) {
          levels[at] = valley - 1;
        }
      }
    }
    const index = water.courses.length;

    if (kind.isToSea && !isOnLand) {
      water.tidal.set(index, kind.isTributary ? points.length : kind.isArm ? 0 : Math.max(0, (shore < 0 ? last : shore) - TIDAL_STATIONS));
    }
    water.armOrbits.push([index]);
    water.courses.push({ kind: 'river', stations, endsInLake: !!kind.isToLake, form: kind.form });
    water.courseLevels.push(levels);

    const under = new Set<number>();

    for (const { point, halfWidth: half } of stations) {
      const [column, row] = grid.toSample(...point);
      const reach = Math.ceil((half + REGION_BANK) / CELL_SIZE);

      for (let y = Math.max(grid.border, Math.round(row) - reach); y <= Math.min(grid.height - grid.border - 1, Math.round(row) + reach); y++) {
        for (let x = Math.max(grid.border, Math.round(column) - reach); x <= Math.min(grid.width - grid.border - 1, Math.round(column) + reach); x++) {
          if (Math.hypot(x - column, y - row) <= reach) {
            under.add(y * grid.width + x);
          }
        }
      }
    }
    under.forEach((at) => covered.set(graph.labels[at], (covered.get(graph.labels[at]) ?? 0) + 1));
  };

  for (const river of rivers) {
    const isMeeting = anchors.imageKind !== 'none' && !river.isToSea && !river.isToLake;
    const copies = copyLine(river.points, river.halfWidth, anchors, isMeeting || anchors.imageKind === 'none');

    if (!copies) {
      continue;
    }
    if (isMeeting && copies.length === 2) {
      lay([...copies[0], ...[...copies[1]].reverse().filter((point) => getDistance(point, copies[0][copies[0].length - 1]) > STATION_STEP * 0.6)], river.halfWidth, { isToSea: false, form: river.form });
      continue;
    }
    const arms = river.arms.map((arm) => ({ ...arm, copies: copyLine(arm.points, arm.halfWidth, anchors, anchors.imageKind === 'none') }));

    copies.forEach((copy, image) => {
      lay(copy, river.halfWidth, { isToSea: river.isToSea, isToLake: river.isToLake || isMeeting, isTributary: river.isTributary, form: river.form });
      arms.forEach((arm) => arm.copies && lay(arm.copies[image], arm.halfWidth, { isToSea: true, isArm: true }));
      if (arms.length >= 2) {
        water.deltas.push(arms.flatMap((arm) => (arm.copies ? [arm.copies[image]] : [])));
      }
    });
    if (isMeeting) {
      water.pools.push({ centre: anchors.imageCentre, radius: MEETING_LAKE_RADIUS, layer: valley });
    }
  }
  layLakes(lakeForms.filter((form) => form === 'oxbow'));

  covered.forEach((samples, region) => {
    if (!startRegions.has(region) && !seas.has(region) && graph.images[region].every((image) => nextRoles[image] !== 'wild') && samples >= REGION_SHARE * graph.regions[region].samples) {
      hold(region);
    }
  });
  wallGorges(input, water, nextRoles, owners);
  return { ...roles, roles: nextRoles, owners };
};

const wallGorges = ({ graph, roles }: RiverInput, water: WaterPlan, nextRoles: RegionRole[], owners: number[]): void => {
  const { regions } = graph;
  const isJoined = (walls: ReadonlySet<number>) =>
    roles.startRegions.slice(1).every((start) => !!findRegionWay(regions, roles.startRegions[0], (region) => region === start, (_, next) => (walls.has(next) || nextRoles[next] === 'wild' || water.seas.includes(next) ? Infinity : 1)));

  for (const { form, stations } of water.courses) {
    if (form !== 'gorge') {
      continue;
    }
    const last = stations.length - 1;
    const middle = stations.slice(Math.round(last * GORGE[0]), Math.round(last * GORGE[1]));
    const walls = new Set(
      regions
        .map((_, at) => at)
        .filter((at) => {
          const { centre } = regions[at];

          return (
            (['open', 'flank', 'highland'].includes(nextRoles[at]) || (nextRoles[at] === 'water' && !water.lakes.some((lake) => lake.regions.includes(at)))) &&
            !water.pools.some((pool) => getDistance(pool.centre, centre) < pool.radius * 1.3 + GORGE_WALL / 2) &&
            roles.starts.every((start) => getDistance(start, centre) > GORGE_FROM_START) &&
            middle.some(({ point, halfWidth }) => getDistance(point, centre) < halfWidth + GORGE_WALL)
          );
        }),
    );

    walls.forEach((at) => !graph.images[at].every((image) => walls.has(image)) && walls.delete(at));
    if (walls.size && isJoined(walls)) {
      walls.forEach((at) => {
        nextRoles[at] = 'wild';
        owners[at] = -1;
      });
    }
  }
};
