import { CELL_SIZE } from '../../../formats/map/mapGround';
import type { LayoutAnchors, WorldPoint } from '../layoutAnchors';
import type { PlanGrid } from './planGrid';
import { STATION_STEP, toStations, type CourseStation, type WaterCourse } from './planWaterCourses';
import { getWidthShare, windLine } from './shapeCourse';
import type { RegionRole } from '../archetypes/archetypeTypes';
import type { ResolvedSettings } from '../generationSettings';
import type { RolePlan } from './growRoles';
import { getBaseHeight } from './planLayers';
import { BANK_WIDTH } from './planLayoutGraph';
import type { RegionGraph } from './planRegions';
import type { TerraceLake } from './planWaterLayers';
import { findRegionWay, getCentreDistance } from './findRegionWay';
import { smoothLine } from '../smoothLine';

const EDGE_REACH = 300;

const OFF_MAP = 20;

const RIVER_WIDTHS: [number, number] = [145, 200];

const RIVER_GROWTH: [number, number] = [0.76, 1.16];
const WIDTH_SWAY = 0.2;

const BEND_WIDENING = 0.25;
const SHARP_TURN = 0.7;
const BEND_REACH = 3;

const GORGE_NARROWING = 0.64;

const MOUTH_WIDENING = 0.45;
const MOUTH_STATIONS = 10;

const WIDTH_SMOOTHING = 5;

const SMOOTHING = 3;

const INTO_SEA = 5;

export const MEETING_LAKE_RADIUS = 300;

export interface RegionLake {
  regions: number[];
  level: number;
}

export interface WaterPlan {
  levels: number[];
  courses: WaterCourse[];
  courseLevels: number[][];
  armOrbits: number[][];
  lakes: RegionLake[];
  pools: TerraceLake[];
  gorges: number[];
  seas: number[];
  tidal: Map<number, number>;
  deltas: WorldPoint[][][];
}

export const toLevel = (layer: number): number => layer + 1;

export const resampleLine = (points: readonly WorldPoint[]): WorldPoint[] => {
  const result: WorldPoint[] = [points[0]];
  let carried = 0;

  for (let at = 1; at < points.length; at++) {
    const [a, b] = [points[at - 1], points[at]];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);

    for (let along = STATION_STEP - carried; along <= length; along += STATION_STEP) {
      result.push([a[0] + ((b[0] - a[0]) * along) / length, a[1] + ((b[1] - a[1]) * along) / length]);
    }
    carried = (carried + length) % STATION_STEP;
  }
  const last = points[points.length - 1];

  if (Math.hypot(last[0] - result[result.length - 1][0], last[1] - result[result.length - 1][1]) > STATION_STEP / 3) {
    result.push(last);
  }
  return result;
};

const RIVER_REACH = 190;
const RIVER_BEND = 560;
const BEND_ROOM = 15;

export const shapeRiverWidths = (stations: CourseStation[], isInGorge: readonly boolean[], endsInLake: boolean, hasRoom: (station: CourseStation, reach: number) => boolean): void => {
  const last = stations.length - 1;
  const headingAt = (at: number) => {
    const [ax, ay] = stations[Math.max(0, at - 1)].point;
    const [bx, by] = stations[Math.min(last, at + 1)].point;

    return Math.atan2(by - ay, bx - ax);
  };
  const shares = stations.map((_, at) => {
    const turn = headingAt(Math.min(last, at + BEND_REACH)) - headingAt(Math.max(0, at - BEND_REACH));
    const bend = Math.min(1, Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) / SHARP_TURN);
    const mouth = endsInLake ? Math.min(1, Math.max(0, (at - (last - MOUTH_STATIONS)) / MOUTH_STATIONS)) : 0;

    const widening = (1 + BEND_WIDENING * bend) * (1 + MOUTH_WIDENING * mouth);
    const share = widening > 1 && !hasRoom(stations[at], stations[at].halfWidth * widening + BANK_WIDTH) ? 1 : widening;

    return share * (isInGorge[at] ? GORGE_NARROWING : 1);
  });

  stations.forEach((station, at) => {
    const window = shares.slice(Math.max(0, at - WIDTH_SMOOTHING), Math.min(stations.length, at + WIDTH_SMOOTHING + 1));

    station.halfWidth *= window.reduce((sum, share) => sum + share, 0) / window.length;
  });
};

export const findOutsidePoint = (size: [number, number], border: number, [x, y]: WorldPoint): WorldPoint => {
  const distances = [x, y, size[0] - x, size[1] - y];
  const side = distances.indexOf(Math.min(...distances));
  const outside = border * CELL_SIZE + OFF_MAP;

  return [[-outside, y], [x, -outside], [size[0] + outside, y], [x, size[1] + outside]][side] as WorldPoint;
};

const findWay = (graph: RegionGraph, isOpen: (region: number) => boolean, from: number, to: number): number[] | undefined =>
  findRegionWay(
    graph.regions,
    from,
    (region) => region === to,
    (current, next) => (isOpen(next) ? getCentreDistance(graph.regions, current, next) : Infinity),
  );

export const planWater = (grid: PlanGrid, graph: RegionGraph, anchors: LayoutAnchors, roles: RolePlan, settings: ResolvedSettings, seed: number): { water: WaterPlan; roles: RolePlan } => {
  const step = settings.layerStep;
  const top = Math.max(0, settings.layers - 1);
  const base = getBaseHeight(settings);
  const levels = [base - settings.seaDrop, ...Array.from({ length: top + 2 }, (_, at) => base + at * step)];
  const water: WaterPlan = { levels, courses: [], courseLevels: [], armOrbits: [], lakes: [], pools: [], gorges: [], seas: [], tidal: new Map(), deltas: [] };
  const { regions, images } = graph;
  const edgeOf = (region: number) => roles.sectors[region].edge;
  const seaReach = settings.archetype.water.sea;
  const hasChannels = settings.archetype.roles.some((rule) => rule.role === 'water' && rule.shape === 'course');
  const isSea = (region: number) => seaReach !== undefined && roles.roles[region] === 'water' && (edgeOf(region) < seaReach || !hasChannels);
  const isWater = (region: number) => roles.roles[region] === 'water' && !isSea(region);

  water.seas = regions.map((_, region) => region).filter(isSea);
  const seen = new Set<number>();
  const covered = new Set<number>();
  const nextRoles: RegionRole[] = [...roles.roles];
  const valley = toLevel(0);

  const trimInSea = (points: WorldPoint[]): WorldPoint[] => {
    if (seaReach === undefined) {
      return points;
    }
    const inSea = points.map((point) => {
      const [column, row] = grid.toSample(...point);
      const at = Math.round(Math.min(grid.height - 1, Math.max(0, row))) * grid.width + Math.round(Math.min(grid.width - 1, Math.max(0, column)));

      return isSea(graph.labels[at]);
    });
    const first = inSea.indexOf(false);
    const last = inSea.lastIndexOf(false);

    return first < 0 ? points : points.slice(Math.max(0, first - INTO_SEA), Math.min(points.length, last + 1 + INTO_SEA));
  };

  for (let first = 0; first < regions.length; first++) {
    if (!isWater(first) || seen.has(first)) {
      continue;
    }
    const body: number[] = [];
    const queue = [first];

    seen.add(first);
    while (queue.length) {
      const region = queue.pop()!;

      body.push(region);
      for (const next of regions[region].neighbours) {
        if (isWater(next) && !seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    const atEdge = new Set(body.filter((region) => (seaReach === undefined ? edgeOf(region) < EDGE_REACH : regions[region].neighbours.some(isSea))));
    const ends: number[] = [];
    const grouped = new Set<number>();

    for (const region of atEdge) {
      if (grouped.has(region)) {
        continue;
      }
      const run = [region];

      grouped.add(region);
      for (let at = 0; at < run.length; at++) {
        for (const next of regions[run[at]].neighbours) {
          if (atEdge.has(next) && !grouped.has(next)) {
            grouped.add(next);
            run.push(next);
          }
        }
      }
      ends.push(run.reduce((best, each) => (edgeOf(each) < edgeOf(best) ? each : best)));
    }
    if (!ends.length || settings.players > settings.archetype.players[1]) {
      water.lakes.push({ regions: body, level: valley });
      continue;
    }
    const isGorge = (region: number) => seaReach === undefined && atEdge.has(region) && edgeOf(region) < EDGE_REACH;

    if (ends.every((end) => covered.has(end))) {
      body.filter(isGorge).forEach((region) => {
        water.gorges.push(region);
        nextRoles[region] = 'wild';
      });
      continue;
    }
    body.forEach((region) => images[region].forEach((image) => covered.add(image)));
    const middle = body.reduce((best, each) => (roles.sectors[each].centre < roles.sectors[best].centre ? each : best));
    const leaders = ends.filter((end, at) => !ends.slice(0, at).some((other) => images[other].includes(end)));
    const isOwnImage = leaders.every((end) => images[end].every((image) => image === end));
    const width = RIVER_WIDTHS[0] + (RIVER_WIDTHS[1] - RIVER_WIDTHS[0]) * ((seed >>> 8) % 1000) / 1000;
    const isInValley = ([x, y]: WorldPoint, reach = width / 2 + BANK_WIDTH) =>
      Array.from({ length: 8 }, (_, turn) => (turn * Math.PI) / 4).every((angle) => {
        const [column, row] = grid.toSample(x + Math.cos(angle) * reach, y + Math.sin(angle) * reach);
        const isInside = column >= grid.border && row >= grid.border && column < grid.width - grid.border && row < grid.height - grid.border;

        return !isInside || isWater(graph.labels[Math.round(row) * grid.width + Math.round(column)]);
      });
    const wind = (points: readonly WorldPoint[], windSeed: number) => windLine(points, windSeed, RIVER_REACH, RIVER_BEND, (_, moved) => isInValley(moved, width / 2 + BEND_ROOM));
    const findSource = (end: number): WorldPoint => {
      const seas = regions[end].neighbours.filter(isSea);

      return seas.length ? regions[seas.reduce((best, each) => (edgeOf(each) < edgeOf(best) ? each : best))].centre : findOutsidePoint(anchors.size, grid.border, regions[end].centre);
    };
    const layArm = (end: number, to: number, meeting: WorldPoint): WorldPoint[] | undefined => {
      const way = findWay(graph, isWater, end, to);

      if (!way) {
        return undefined;
      }
      return trimInSea(resampleLine(smoothLine([findSource(end), ...way.map((region) => regions[region].centre), meeting], SMOOTHING)));
    };
    const arms: WorldPoint[][] = [];
    const orbits: number[][] = [];
    const meeting: WorldPoint = anchors.imageKind === 'none' ? regions[middle].centre : anchors.imageCentre;

    if (isOwnImage && leaders.length === 2) {
      const line = layArm(leaders[0], leaders[1], regions[leaders[1]].centre);

      if (line) {
        orbits.push([arms.length]);
        arms.push(wind(trimInSea([...line, findSource(leaders[1])]), seed));
      }
    } else {
      for (const end of leaders) {
        const line = layArm(end, middle, meeting);

        if (!line) {
          continue;
        }
        const copies = line.map((point) => anchors.getImages(...point));
        const orbit: number[] = [];

        copies[0].forEach((_, image) => {
          const copy = wind(
            copies.map((each) => each[image]),
            seed ^ (image * 0x9e37),
          );

          if (!arms.some((other) => Math.hypot(other[0][0] - copy[0][0], other[0][1] - copy[0][1]) < 20 && Math.hypot(other[other.length - 1][0] - copy[copy.length - 1][0], other[other.length - 1][1] - copy[copy.length - 1][1]) < 20)) {
            orbit.push(arms.length);
            arms.push(copy);
          }
        });
        orbits.push(orbit);
      }
    }
    const isThrough = orbits.length === 1 && arms.length === 2 && !isOwnImage;
    const firstArm = water.courses.length;

    arms.forEach((points, index) => {
      const isOutflow = isThrough && index === 1;
      const flow = isOutflow ? [...points].reverse() : points;
      const downstream = (at: number) => (at / Math.max(1, flow.length - 1)) * (isThrough ? 0.5 : 1) + (isOutflow ? 0.5 : 0);
      const before = isOutflow ? arms[0].length - 1 : 0;
      const stations = toStations(flow, (at) => (width / 2) * getWidthShare((before + at) * STATION_STEP, downstream(at), RIVER_GROWTH, WIDTH_SWAY, seed ^ 0x2d1 ^ (isThrough ? 0 : index * 0x9e37)));

      const roomy = stations.map(({ point, halfWidth }) => (isInValley(point, halfWidth + BANK_WIDTH) ? halfWidth : Math.min(halfWidth, width / 2)));

      stations.forEach((station, at) => {
        const near = roomy.slice(Math.max(0, at - WIDTH_SMOOTHING), at + WIDTH_SMOOTHING + 1);

        station.halfWidth = near.reduce((sum, each) => sum + each, 0) / near.length;
      });
      const isInGorge = stations.map(({ point }) => {
        const [column, row] = grid.toSample(...point);
        const isInside = column >= grid.border && row >= grid.border && column < grid.width - grid.border && row < grid.height - grid.border;

        return !isInside || isGorge(graph.labels[Math.round(row) * grid.width + Math.round(column)]);
      });
      const levelsAlong = stations.map(() => valley);

      shapeRiverWidths(stations, isInGorge, arms.length >= 3, ({ point, normal }, reach) =>
        [-1, 1].every((side) => {
          const [column, row] = grid.toSample(point[0] + normal[0] * side * reach, point[1] + normal[1] * side * reach);
          const isInside = column >= grid.border && row >= grid.border && column < grid.width - grid.border && row < grid.height - grid.border;

          return !isInside || isWater(graph.labels[Math.round(row) * grid.width + Math.round(column)]);
        }),
      );

      if (seaReach !== undefined) {
        const isInSea = stations.map(({ point }) => {
          const [column, row] = grid.toSample(...point);

          return isSea(graph.labels[Math.round(Math.min(grid.height - 1, Math.max(0, row))) * grid.width + Math.round(Math.min(grid.width - 1, Math.max(0, column)))]);
        });

        for (let at = 0; at < stations.length && isInSea[at]; at++) {
          levelsAlong[at] = valley - 1;
        }
        for (let at = stations.length - 1; at >= 0 && isInSea[at]; at--) {
          levelsAlong[at] = valley - 1;
        }
      } else if (isOutflow) {
        for (let at = stations.length - 1; at >= 0 && isInGorge[at]; at--) {
          levelsAlong[at] = valley - 1;
        }
      } else {
        for (let at = 0; at < stations.length && isInGorge[at]; at++) {
          levelsAlong[at] = valley + 1;
        }
      }
      water.courses.push({ kind: 'river', stations, endsInLake: arms.length >= 3 });
      water.courseLevels.push(levelsAlong);
    });
    water.armOrbits.push(...orbits.filter((orbit) => orbit.length).map((orbit) => orbit.map((at) => firstArm + at)));
    for (const region of body) {
      if (isGorge(region)) {
        water.gorges.push(region);
        nextRoles[region] = 'wild';
      }
    }
    if (arms.length >= 3) {
      water.pools.push({ centre: meeting, radius: MEETING_LAKE_RADIUS, layer: valley });
    }
  }
  return { water, roles: { ...roles, roles: nextRoles } };
};
