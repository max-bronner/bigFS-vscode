import { CELL_SIZE } from '../../../formats/map/mapGround';
import type { WorldPoint } from '../layoutAnchors';
import { getValueNoise } from '../noise';
import { measureChamfer, type PlanGrid } from '../plan/planGrid';
import { forEachInDisc, forEachInRamp } from '../plan/planTerraces';
import { BANK_WIDTH } from '../plan/planLayoutGraph';
import { getWidthShare, windLine } from '../plan/shapeCourse';
import { STATION_STEP, toStations, type WaterCourse } from '../plan/planWaterCourses';
import type { TerraceLake } from '../plan/planWaterLayers';
import { RIM_STYLES, type RimStyle } from '../archetypes/archetypeTypes';
import type { MapPlan } from '../plan/planMap';
import { SHORE_SETBACK } from './floodSea';
import { toLevel } from '../plan/planWater';
import { smoothLine } from '../smoothLine';

const LEAST_FLOW = 120;

const SOURCE_GAP = 700;

const MOST_LENGTH = 1600;
const MOST_FEEDER_LENGTH = 2600;
const LEAST_LENGTH = 350;
const LEAST_TO_SEA = 800;

const STREAM_WIDTHS: [number, number] = [40, 62];
const STREAM_GROWTH: [number, number] = [0.6, 1.35];
const STREAM_SWAY = 0.32;

const STREAM_REACH = 75;
const STREAM_BEND = 330;

const WIND_ROOM = 5;

const GROUND_SCALE = 260;
const HARD_GROUND = 1.3;

const SPRING_RADII: [number, number] = [62, 84];
const TARN_RADII: [number, number] = [46, 60];

const HEADWATER_REACH = 44;
const LEAST_HEADWATER = 3;
const SPRING_ROOM = 12;
const HEADWATER_TOLERANCE = 6;

const PLUNGE_POOL = [1.15, 1.6, 1.4, 1.1];

const ESTUARY_STATIONS = 7;
const INTO_SEA = 8;
const ESTUARY_WIDENING = 0.9;

const TARN_REACH = 420;

const EDGE_ROOM = 200;

const PLACE_ROOM = 260;

const ROUTE_ROOM = 70;

const END_POND_RADII: [number, number] = [70, 110];
const END_POND_ROOM = 60;

const WILD_ROOM = 8;

const FALLS: readonly RimStyle[] = ['cliff', 'brokenCliff', 'steppedTerraces', 'steepBank', 'woodedBank'];

export interface Spring {
  centre: WorldPoint;
  radius: number;
  level: number;
  flow: number;
}

export interface StreamPlan {
  streams: WaterCourse[];
  levels: number[][];
  ponds: TerraceLake[];
  springs: Spring[];
}

export interface StreamInput {
  plan: MapPlan;
  heights: Float32Array;
  layers: Uint8Array;
  rimStyles: Uint8Array;
  lakeWet?: Uint8Array;
  shore?: Uint8Array;
  seed: number;
}

class SampleHeap {
  private items: number[] = [];
  private keys: number[] = [];

  get size(): number {
    return this.items.length;
  }

  push(item: number, key: number): void {
    this.items.push(item);
    this.keys.push(key);
    let at = this.items.length - 1;

    while (at > 0) {
      const parent = (at - 1) >> 1;

      if (this.keys[parent] <= this.keys[at]) {
        break;
      }
      this.swap(at, parent);
      at = parent;
    }
  }

  pop(): number {
    const top = this.items[0];
    const lastItem = this.items.pop()!;
    const lastKey = this.keys.pop()!;

    if (this.items.length) {
      this.items[0] = lastItem;
      this.keys[0] = lastKey;
      let at = 0;

      for (;;) {
        const left = at * 2 + 1;
        const right = left + 1;
        let least = at;

        if (left < this.items.length && this.keys[left] < this.keys[least]) {
          least = left;
        }
        if (right < this.items.length && this.keys[right] < this.keys[least]) {
          least = right;
        }
        if (least === at) {
          break;
        }
        this.swap(at, least);
        at = least;
      }
    }
    return top;
  }

  private swap(a: number, b: number): void {
    [this.items[a], this.items[b]] = [this.items[b], this.items[a]];
    [this.keys[a], this.keys[b]] = [this.keys[b], this.keys[a]];
  }
}

const NEIGHBOURS: readonly [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

export const measureFlow = (heights: Float32Array, width: number, height: number, outlets: Uint8Array): { receivers: Int32Array; flow: Float32Array; filled: Float32Array } => {
  const count = width * height;
  const receivers = new Int32Array(count).fill(-1);
  const order = new Int32Array(count);
  const filled = Float32Array.from(heights);
  const isDone = new Uint8Array(count);
  const heap = new SampleHeap();
  let popped = 0;

  for (let at = 0; at < count; at++) {
    const column = at % width;
    const row = (at - column) / width;

    if (outlets[at] || column === 0 || row === 0 || column === width - 1 || row === height - 1) {
      isDone[at] = 1;
      heap.push(at, filled[at]);
    }
  }
  while (heap.size) {
    const at = heap.pop();
    const column = at % width;
    const row = (at - column) / width;

    order[popped++] = at;
    for (const [dx, dy] of NEIGHBOURS) {
      const c = column + dx;
      const r = row + dy;

      if (c < 0 || r < 0 || c >= width || r >= height) {
        continue;
      }
      const next = r * width + c;

      if (isDone[next]) {
        continue;
      }
      isDone[next] = 1;
      filled[next] = Math.max(filled[next], filled[at] + 1e-3);
      receivers[next] = at;
      heap.push(next, filled[next]);
    }
  }
  const flow = new Float32Array(count).fill(1);

  for (let at = popped - 1; at >= 0; at--) {
    const sample = order[at];

    if (receivers[sample] >= 0) {
      flow[receivers[sample]] += flow[sample];
    }
  }
  return { receivers, flow, filled };
};

export const flowStreams = (input: StreamInput): StreamPlan => {
  const { plan, heights, layers, seed } = input;
  const { grid, anchors, terraces, water, crossings, routes, roles, farms, rules } = plan;
  const { width, height } = grid;
  const count = width * height;
  const wanted = plan.settings.archetype.water.streams;
  const result: StreamPlan = { streams: [], levels: [], ponds: [], springs: [] };

  if (!wanted) {
    return result;
  }
  const wet = new Uint8Array(count);

  for (const course of water.courses) {
    for (const { point, halfWidth } of course.stations) {
      forEachInDisc(grid, point, halfWidth, (at) => (wet[at] = 1));
    }
  }
  const lakeRegions = new Set(water.lakes.flatMap((lake) => lake.regions));

  for (let at = 0; at < count; at++) {
    if (input.lakeWet ? input.lakeWet[at] : lakeRegions.has(plan.graph.labels[at]) && !terraces.merged[at]) {
      wet[at] = 1;
    }
  }
  for (const pond of [...water.pools, ...crossings.ponds]) {
    forEachInDisc(grid, pond.centre, pond.radius * 0.8, (at) => (wet[at] = 1));
  }
  const isSea = new Uint8Array(count);

  if (water.seas.length) {
    const seas = new Set(water.seas);

    for (let at = 0; at < count; at++) {
      isSea[at] = seas.has(plan.graph.labels[at]) && !terraces.wild[at] && !terraces.merged[at] ? 1 : 0;
      wet[at] ||= isSea[at];
    }
  }
  const isTidal = new Uint8Array(count);

  water.tidal.forEach((_, course) => water.courses[course].stations.forEach(({ point, halfWidth }) => forEachInDisc(grid, point, halfWidth, (at) => (isTidal[at] = 1))));
  const seaDepths = water.seas.length ? measureChamfer(isSea, width, height, 0) : undefined;
  const { flow, receivers } = measureFlow(heights, width, height, wet);
  const blocked = new Uint8Array(count);
  const edge = grid.border + EDGE_ROOM / CELL_SIZE;

  for (let at = 0; at < count; at++) {
    const column = at % width;
    const row = (at - column) / width;

    blocked[at] = terraces.wild[at] || column < edge || row < edge || column >= width - edge || row >= height - edge ? 1 : 0;
  }
  roles.starts.forEach((start) => forEachInDisc(grid, start, rules.castleRadius + 2 * rules.farmRadius, (at) => (blocked[at] = 1)));
  farms.forEach((farm) => forEachInDisc(grid, farm.centre, farm.radius + 30, (at) => (blocked[at] = 1)));
  for (const ramp of routes.ramps) {
    forEachInRamp(grid, ramp, ROUTE_ROOM, (at) => (blocked[at] = 1));
  }
  for (const crossing of [...crossings.fords, ...crossings.bridges]) {
    forEachInDisc(grid, crossing.point, 260, (at) => (blocked[at] = 1));
  }
  for (const route of routes.routes) {
    for (const region of [route.regions[0], route.regions[route.regions.length - 1]]) {
      forEachInDisc(grid, plan.graph.regions[region].centre, PLACE_ROOM, (at) => (blocked[at] = 1));
    }
  }
  for (const site of plan.sites) {
    forEachInDisc(grid, site.point, PLACE_ROOM, (at) => (blocked[at] = 1));
  }
  const room = measureChamfer(Uint8Array.from(blocked, (value, at) => (value || wet[at] ? 1 : 0)), width, height, 1);
  const fromWild = measureChamfer(terraces.wild, width, height, 1);
  const isCanonical = (at: number) => anchors.imageKind === 'none' || anchors.isCanonical(...grid.toWorld(at % width, Math.floor(at / width)));
  const feedsLake = water.lakes.length > 0 || water.seas.length > 0;

  const sources: { at: number; flow: number; pond?: TerraceLake }[] = [];

  for (let at = 0; at < count; at++) {
    if (blocked[at] || wet[at] || flow[at] < LEAST_FLOW) {
      continue;
    }
    const column = at % width;
    const row = (at - column) / width;
    const isMouth = NEIGHBOURS.some(([dx, dy]) => {
      const next = (row + dy) * width + column + dx;

      return terraces.wild[next] === 1;
    });

    if (isMouth && isCanonical(at)) {
      sources.push({ at, flow: flow[at] });
    }
  }
  for (const pond of [...water.pools, ...crossings.ponds]) {
    const [column, row] = grid.toSample(...pond.centre);
    const at = Math.round(row) * width + Math.round(column);

    if (pond.layer > toLevel(0) && isCanonical(at)) {
      sources.push({ at, flow: Infinity, pond });
    }
  }
  const tarns = water.pools.filter((pool) => pool.isTarn);
  const isByTarn = (at: number) => {
    const [x, y] = grid.toWorld(at % width, Math.floor(at / width));

    return tarns.some(({ centre, radius }) => Math.hypot(centre[0] - x, centre[1] - y) < radius + TARN_REACH);
  };

  sources.sort((a, b) => Number(isByTarn(b.at)) - Number(isByTarn(a.at)) || b.flow - a.flow);
  const laid: WorldPoint[] = [];

  for (const source of sources) {
    if (result.streams.length >= wanted * Math.max(1, anchors.getImages(0, 0).length)) {
      break;
    }
    const point = grid.toWorld(source.at % width, Math.floor(source.at / width));

    if (laid.some(([x, y]) => Math.hypot(x - point[0], y - point[1]) < SOURCE_GAP)) {
      continue;
    }
    const own = new Set<number>();

    if (source.pond) {
      forEachInDisc(grid, source.pond.centre, source.pond.radius * 1.3, (at) => own.add(at));
    }
    const path = traceStream(input, source.at, { blocked, wet, room, own, fromWild }, feedsLake ? { mostLength: MOST_FEEDER_LENGTH, mayEndInPond: water.seas.length > 0 } : { mostLength: MOST_LENGTH, mayEndInPond: true });

    if (!path || (isSea[path.samples[path.samples.length - 1]] && path.samples.length * CELL_SIZE < LEAST_TO_SEA)) {
      continue;
    }
    laid.push(point);
    const laidBefore = result.streams.length;
    const widthAcross = STREAM_WIDTHS[0] + (STREAM_WIDTHS[1] - STREAM_WIDTHS[0]) * ((source.at * 2654435761) % 1000) / 1000;
    const streamSeed = seed ^ (source.at * 2654435761);
    const toLine = (samples: readonly number[]) => resample(smooth(samples.map((at) => grid.toWorld(at % width, Math.floor(at / width)))));
    const way = toLine(path.samples);
    const sampleAt = ([x, y]: WorldPoint) => {
      const [column, row] = grid.toSample(x, y);

      return Math.min(height - 1, Math.max(0, Math.round(row))) * width + Math.min(width - 1, Math.max(0, Math.round(column)));
    };
    const wound = windLine(way, streamSeed, STREAM_REACH, STREAM_BEND, (at, moved) => {
      const here = sampleAt(way[at]);
      const there = sampleAt(moved);

      return layers[there] === layers[here] && !wet[there] && room[there] >= Math.min(WIND_ROOM, room[here]) && (!input.rimStyles[there] || !!input.rimStyles[here]);
    });
    const headwater = source.pond ? [] : traceHeadwater(source.at, receivers, flow, terraces.wild, grid);
    const head = headwater.length > 4 ? toLine([...headwater, source.at]).slice(0, -1) : [];
    const line = [...head, ...wound];
    const images = line.map((each) => anchors.getImages(...each));

    images[0].forEach((_, image) => {
      const mapped = images.map((each) => each[image]);
      const copy = path.endsInPond ? mapped : leadToWater(mapped, input, wet);

      if (result.streams.some((other) => Math.hypot(other.stations[0].point[0] - copy[0][0], other.stations[0].point[1] - copy[0][1]) < 20)) {
        return;
      }
      const enters = seaDepths ? copy.findIndex((each) => isSea[sampleAt(each)]) : -1;
      const reached = enters < 0 ? copy : runIntoSea(copy.slice(0, enters + 1), seaDepths!, plan);

      if (reached.length <= head.length + 1) {
        return;
      }
      let level = Infinity;
      const levels = reached.map((each, at) => {
        level = at < head.length ? level : Math.min(level, toLevel(layers[sampleAt(each)] ?? 0));
        return level;
      });

      const joins = enters < 0 && water.tidal.size ? copy.findIndex((each) => isTidal[sampleAt(each)]) : enters;

      const shoreAt = plan.settings.coast === 'cliffs' && input.shore ? reached.findIndex((each) => input.shore![sampleAt(each)]) : -1;

      if (shoreAt >= 0) {
        levels.fill(toLevel(0) - 1, Math.max(head.length + 1, shoreAt - SHORE_SETBACK));
      } else if (joins >= 0) {
        for (let at = Math.max(head.length + 1, joins - ESTUARY_STATIONS); at < levels.length; at++) {
          levels[at] = toLevel(0) - 1;
        }
      }
      const falling = raiseHeadwater(reached, levels, head.length, input, widthAcross / 2);
      const points = reached.slice(falling);
      const kept = levels.slice(falling);
      const stations = toStations(points, (at) => {
        const downstream = at / Math.max(1, points.length - 1);
        const fall = PLUNGE_POOL.findIndex((_, after) => at > after && kept[at - after - 1] > kept[at - after]);
        const mouth = enters < 0 || shoreAt >= 0 ? 0 : Math.max(0, 1 - (points.length - 1 - at) / (ESTUARY_STATIONS + INTO_SEA));

        return (widthAcross / 2) * getWidthShare(at * STATION_STEP, downstream, STREAM_GROWTH, STREAM_SWAY, streamSeed ^ (image * 0x9e37)) * (fall < 0 ? 1 : PLUNGE_POOL[fall]) * (1 + ESTUARY_WIDENING * mouth);
      });

      result.streams.push({ kind: 'stream', stations, endsInLake: path.endsInPond });
      result.levels.push(kept);
      if (!source.pond) {
        const radii = falling < head.length ? TARN_RADII : SPRING_RADII;
        const [[x, y], [nextX, nextY]] = [points[0], points[Math.min(2, points.length - 1)]];
        const spring: Spring = { centre: [x, y], radius: radii[0] + (radii[1] - radii[0]) * getValueNoise(x, y, 90, seed), level: kept[0], flow: Math.atan2(nextY - y, nextX - x) };

        result.springs.push(spring);
        result.ponds.push({ centre: spring.centre, radius: spring.radius, layer: spring.level });
      }
      if (path.pond) {
        const [px, py] = anchors.getImages(...path.pond.centre)[image];

        result.ponds.push({ ...path.pond, centre: [px, py] });
      }
    });
    result.streams.slice(laidBefore).forEach((stream, index) => {
      const levels = result.levels[laidBefore + index];

      stream.stations.forEach(({ point, halfWidth }, station) => {
        const joins = levels[station] <= toLevel(layers[sampleAt(point)]);

        forEachInDisc(grid, point, halfWidth, (at) => ((joins ? wet : blocked)[at] = 1));
      });
    });
  }
  return result;
};

const traceHeadwater = (source: number, receivers: Int32Array, flow: Float32Array, wild: Uint8Array, { width, height, border }: PlanGrid): number[] => {
  const isInPlay = (at: number) => Math.min(at % width, width - 1 - (at % width), Math.floor(at / width), height - 1 - Math.floor(at / width)) >= border + SPRING_ROOM;
  const samples: number[] = [];

  for (let at = source; samples.length < HEADWATER_REACH; ) {
    const [column, row] = [at % width, Math.floor(at / width)];
    const from = NEIGHBOURS.map(([dx, dy]) => (row + dy) * width + column + dx).filter((next) => receivers[next] === at && (wild[next] || samples.length === 0) && isInPlay(next));

    if (!from.length) {
      break;
    }
    at = from.reduce((best, next) => (flow[next] > flow[best] ? next : best));
    samples.unshift(at);
  }
  return samples;
};

const raiseHeadwater = (points: readonly WorldPoint[], levels: number[], count: number, { plan, heights }: StreamInput, halfWidth: number): number => {
  const { grid, water } = plan;
  const reach = halfWidth + BANK_WIDTH;
  const groundAt = (x: number, y: number) => {
    const [column, row] = grid.toSample(x, y);

    return heights[Math.min(grid.height - 1, Math.max(0, Math.round(row))) * grid.width + Math.min(grid.width - 1, Math.max(0, Math.round(column)))];
  };
  let level = levels[count] ?? toLevel(0);
  const lowest = level;
  let run = 0;

  for (let at = count - 1; at >= 0; at--) {
    const [ax, ay] = points[at];
    const [bx, by] = points[at + 1];
    const length = Math.hypot(bx - ax, by - ay) || 1;
    const beside = [-1, 1].map((side) => groundAt(ax - ((by - ay) / length) * side * reach, ay + ((bx - ax) / length) * side * reach));

    if (level + 1 < water.levels.length && (level === lowest || run >= LEAST_HEADWATER) && at >= LEAST_HEADWATER - 1 && Math.min(...beside, groundAt(ax, ay)) >= water.levels[level + 1] - HEADWATER_TOLERANCE) {
      level++;
      run = 0;
    }
    levels[at] = level;
    run++;
  }
  return level > lowest ? 0 : count;
};

const runIntoSea = (points: readonly WorldPoint[], depths: Float32Array, { grid }: MapPlan): WorldPoint[] => {
  const line = [...points];

  for (let step = 0; step < INTO_SEA; step++) {
    const [x, y] = line[line.length - 1];
    const [px, py] = line[Math.max(0, line.length - 2)];
    const heading = Math.atan2(y - py, x - px);
    const turns = [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2].map((turn) => {
      const next: WorldPoint = [x + Math.cos(heading + turn) * STATION_STEP, y + Math.sin(heading + turn) * STATION_STEP];
      const [column, row] = grid.toSample(...next);
      const at = Math.min(grid.height - 1, Math.max(0, Math.round(row))) * grid.width + Math.min(grid.width - 1, Math.max(0, Math.round(column)));

      return { next, depth: depths[at] - Math.abs(turn) * 0.5 };
    });

    line.push(turns.reduce((best, each) => (each.depth > best.depth ? each : best)).next);
  }
  return line;
};

interface StreamPath {
  samples: number[];
  endsInPond: boolean;
  pond?: TerraceLake;
}

interface StreamGround {
  blocked: Uint8Array;
  wet: Uint8Array;
  room: Float32Array;
  own: ReadonlySet<number>;
  fromWild: Float32Array;
}

interface StreamReach {
  mostLength: number;
  mayEndInPond: boolean;
}

const traceStream = (input: StreamInput, source: number, { blocked, wet, room, own, fromWild }: StreamGround, { mostLength, mayEndInPond }: StreamReach): StreamPath | undefined => {
  const { plan, heights, layers, rimStyles } = input;
  const { width, height } = plan.grid;
  const reach = Math.ceil(mostLength / CELL_SIZE);
  const sourceColumn = source % width;
  const sourceRow = Math.floor(source / width);
  const cost = new Map<number, number>([[source, 0]]);
  const previous = new Map<number, number>();
  const heap = new SampleHeap();
  const falls = new Set(FALLS.map((style) => RIM_STYLES.indexOf(style) + 1));
  let found = -1;
  let farthest = source;

  heap.push(source, 0);
  while (heap.size) {
    const at = heap.pop();
    const here = cost.get(at)!;

    if (wet[at] && !own.has(at)) {
      found = at;
      break;
    }
    const column = at % width;
    const row = (at - column) / width;

    if (layers[at] < layers[farthest] || (layers[at] === layers[farthest] && here > cost.get(farthest)! && room[at] * CELL_SIZE > END_POND_RADII[0] + END_POND_ROOM)) {
      farthest = at;
    }
    for (const [dx, dy] of NEIGHBOURS) {
      const c = column + dx;
      const r = row + dy;

      if (c < 0 || r < 0 || c >= width || r >= height || Math.abs(c - sourceColumn) > reach || Math.abs(r - sourceRow) > reach) {
        continue;
      }
      const next = r * width + c;

      if ((blocked[next] && !wet[next] && !own.has(next)) || layers[next] > layers[at]) {
        continue;
      }
      if (layers[next] < layers[at] && !falls.has(rimStyles[next]) && !falls.has(rimStyles[at])) {
        continue;
      }
      const step = (dx && dy ? Math.SQRT2 : 1) * (0.4 + HARD_GROUND * getValueNoise(...plan.grid.toWorld(c, r), GROUND_SCALE, input.seed ^ 0x3b1)) + Math.max(0, heights[next] - heights[at]) * 0.5 + (rimStyles[next] && layers[next] === layers[at] ? 2 : 0) + (fromWild[next] < WILD_ROOM ? 3 : 0);
      const total = here + step;

      if (total * CELL_SIZE > mostLength * 1.4) {
        continue;
      }
      if (total < (cost.get(next) ?? Infinity)) {
        cost.set(next, total);
        previous.set(next, at);
        heap.push(next, total);
      }
    }
  }
  const end = found >= 0 ? found : farthest;
  const samples: number[] = [];

  for (let at: number | undefined = end; at !== undefined; at = previous.get(at)) {
    samples.unshift(at);
  }
  const length = samples.length * CELL_SIZE;

  if (length < LEAST_LENGTH) {
    return undefined;
  }
  if (found >= 0) {
    return { samples, endsInPond: false };
  }
  if (!mayEndInPond) {
    return undefined;
  }
  const radius = Math.min(END_POND_RADII[1], (room[end] * CELL_SIZE - END_POND_ROOM) / 1.22);

  if (radius < END_POND_RADII[0]) {
    return undefined;
  }
  return { samples, endsInPond: true, pond: { centre: plan.grid.toWorld(end % width, Math.floor(end / width)), radius, layer: toLevel(layers[end]) } };
};

const INTO_WATER = 30;

const MOST_LEAD = 400;

export const leadToWater = (points: readonly WorldPoint[], { plan, layers }: Pick<StreamInput, 'plan' | 'layers'>, wet: Uint8Array): WorldPoint[] => {
  const { grid } = plan;
  const { width, height } = grid;
  const sampleAt = ([x, y]: WorldPoint) => {
    const [column, row] = grid.toSample(x, y);
    const c = Math.round(column);
    const r = Math.round(row);

    return c < 0 || r < 0 || c >= width || r >= height ? -1 : r * width + c;
  };
  const isWet = (point: WorldPoint) => sampleAt(point) >= 0 && wet[sampleAt(point)] === 1;
  const reachInto = (line: WorldPoint[]): WorldPoint[] => {
    const [ax, ay] = line[Math.max(0, line.length - 2)];
    const [bx, by] = line[line.length - 1];
    const length = Math.hypot(bx - ax, by - ay) || 1;

    const ahead = (distance: number): WorldPoint => [bx + ((bx - ax) / length) * distance, by + ((by - ay) / length) * distance];

    return [...line, ahead([INTO_WATER, INTO_WATER * 0.6].find((distance) => isWet(ahead(distance))) ?? INTO_WATER * 0.3)];
  };
  let left = 0;

  while (left < points.length && isWet(points[left])) {
    left++;
  }
  const entered = points.findIndex((point, at) => at >= left && isWet(point));

  if (entered > 0) {
    return reachInto(points.slice(0, entered + 1));
  }
  const end = sampleAt(points[points.length - 1]);

  if (end < 0) {
    return [...points];
  }
  const previous = new Map<number, number>([[end, -1]]);
  const queue = [end];
  const reach = MOST_LEAD / CELL_SIZE;
  const [endColumn, endRow] = [end % width, Math.floor(end / width)];
  let found = -1;

  for (let at = 0; at < queue.length && found < 0; at++) {
    const sample = queue[at];
    const column = sample % width;
    const row = (sample - column) / width;

    for (const [dx, dy] of NEIGHBOURS) {
      const c = column + dx;
      const r = row + dy;
      const next = r * width + c;

      if (c < 0 || r < 0 || c >= width || r >= height || previous.has(next) || Math.hypot(c - endColumn, r - endRow) > reach) {
        continue;
      }
      if (wet[next]) {
        previous.set(next, sample);
        found = next;
        break;
      }
      if (plan.terraces.wild[next] || layers[next] > layers[end]) {
        continue;
      }
      previous.set(next, sample);
      queue.push(next);
    }
  }
  if (found < 0) {
    return [...points];
  }
  const lead: WorldPoint[] = [];

  for (let at = found; at !== end; at = previous.get(at)!) {
    lead.unshift(grid.toWorld(at % width, Math.floor(at / width)));
  }
  return reachInto([...points, ...lead.filter((_, at) => at % 4 === 3 || at === lead.length - 1)]);
};

const smooth = (points: readonly WorldPoint[]): WorldPoint[] =>
  smoothLine(points.filter((_, at) => at % 3 === 0 || at === points.length - 1), 2);

const resample = (points: readonly WorldPoint[]): WorldPoint[] => {
  const result: WorldPoint[] = [points[0]];
  let left = STATION_STEP;

  for (let at = 1; at < points.length; at++) {
    let [ax, ay] = points[at - 1];
    const [bx, by] = points[at];
    let length = Math.hypot(bx - ax, by - ay);

    while (length >= left) {
      ax += ((bx - ax) * left) / length;
      ay += ((by - ay) * left) / length;
      result.push([ax, ay]);
      length -= left;
      left = STATION_STEP;
    }
    left -= length;
  }
  return result;
};

