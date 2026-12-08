import { CELL_SIZE } from '../../../formats/map/mapGround';
import type { WorldPoint } from '../layoutAnchors';
import { getValueNoise } from '../noise';
import { measureChamfer } from '../plan/planGrid';
import { forEachInDisc, forEachInRamp } from '../plan/planTerraces';
import { STATION_STEP, toStations, type WaterCourse } from '../plan/planWaterCourses';
import type { TerraceLake } from '../plan/planWaterLayers';
import { RIM_STYLES, type RimStyle } from '../archetypes/archetypeTypes';
import type { MapPlan } from '../plan/planMap';
import { toLevel } from '../plan/planWater';

const LEAST_FLOW = 120;

const SOURCE_GAP = 700;

const MOST_LENGTH = 1600;
const MOST_FEEDER_LENGTH = 2600;
const LEAST_LENGTH = 350;

const STREAM_WIDTHS: [number, number] = [30, 52];

const EDGE_ROOM = 200;

const PLACE_ROOM = 260;

const ROUTE_ROOM = 70;

const END_POND_RADII: [number, number] = [70, 110];
const END_POND_ROOM = 60;

const WILD_ROOM = 8;

const FALLS: readonly RimStyle[] = ['cliff', 'brokenCliff', 'steppedTerraces', 'steepBank', 'woodedBank'];

export interface StreamPlan {
  streams: WaterCourse[];
  levels: number[][];
  ponds: TerraceLake[];
}

export interface StreamInput {
  plan: MapPlan;
  heights: Float32Array;
  layers: Uint8Array;
  rimStyles: Uint8Array;
  lakeWet?: Uint8Array;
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
  const result: StreamPlan = { streams: [], levels: [], ponds: [] };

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
  const { flow } = measureFlow(heights, width, height, wet);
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
  const feedsLake = water.lakes.length > 0;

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
  sources.sort((a, b) => b.flow - a.flow);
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
    const path = traceStream(input, source.at, { blocked, wet, room, own, fromWild }, feedsLake ? { mostLength: MOST_FEEDER_LENGTH, mayEndInPond: false } : { mostLength: MOST_LENGTH, mayEndInPond: true });

    if (!path) {
      continue;
    }
    laid.push(point);
    const laidBefore = result.streams.length;
    const widthAcross = STREAM_WIDTHS[0] + (STREAM_WIDTHS[1] - STREAM_WIDTHS[0]) * ((source.at * 2654435761) % 1000) / 1000;
    const points = path.samples.map((at) => grid.toWorld(at % width, Math.floor(at / width)));
    const line = resample(smooth(points));
    const halfWidth = (at: number) => (widthAcross / 2) * (0.85 + 0.3 * getValueNoise(at * STATION_STEP, 7, 200, seed ^ 0x5b1));
    const images = line.map((each) => anchors.getImages(...each));

    images[0].forEach((_, image) => {
      const mapped = images.map((each) => each[image]);
      const copy = path.endsInPond ? mapped : leadToWater(mapped, input, wet);

      if (result.streams.some((other) => Math.hypot(other.stations[0].point[0] - copy[0][0], other.stations[0].point[1] - copy[0][1]) < 20)) {
        return;
      }
      const stations = toStations(copy, halfWidth);
      let level = Infinity;
      const levels = stations.map(({ point: [x, y] }) => {
        const [column, row] = grid.toSample(x, y);

        level = Math.min(level, toLevel(layers[Math.round(row) * width + Math.round(column)] ?? 0));
        return level;
      });

      result.streams.push({ kind: 'stream', stations, endsInLake: path.endsInPond });
      result.levels.push(levels);
      if (path.pond) {
        const [px, py] = anchors.getImages(...path.pond.centre)[image];

        result.ponds.push({ ...path.pond, centre: [px, py] });
      }
    });
    for (const stream of result.streams.slice(laidBefore)) {
      for (const { point, halfWidth } of stream.stations) {
        forEachInDisc(grid, point, halfWidth, (at) => (wet[at] = 1));
      }
    }
  }
  return result;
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
      const step = (dx && dy ? Math.SQRT2 : 1) + Math.max(0, heights[next] - heights[at]) * 0.5 + (rimStyles[next] && layers[next] === layers[at] ? 2 : 0) + (fromWild[next] < WILD_ROOM ? 3 : 0);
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

    return [...line, [bx + ((bx - ax) / length) * INTO_WATER, by + ((by - ay) / length) * INTO_WATER]];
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

const smooth = (points: readonly WorldPoint[]): WorldPoint[] => {
  let line = points.filter((_, at) => at % 3 === 0 || at === points.length - 1);

  for (let round = 0; round < 2; round++) {
    const next: WorldPoint[] = [line[0]];

    for (let at = 0; at < line.length - 1; at++) {
      const [a, b] = [line[at], line[at + 1]];

      next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    next.push(line[line.length - 1]);
    line = next;
  }
  return line;
};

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

