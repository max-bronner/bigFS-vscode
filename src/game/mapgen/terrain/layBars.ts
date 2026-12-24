import type { RiverForm } from '../archetypes/archetypeTypes';
import type { WorldPoint } from '../layoutAnchors';
import { createRandom, getFractalNoise, smoothstep } from '../noise';
import type { PlanGrid } from '../plan/planGrid';
import { STATION_STEP } from '../plan/planWaterCourses';
import type { TerraceWater } from '../plan/planWaterLayers';
import { getRiverSurface } from './carveWater';

interface BarPattern {
  gap: [number, number];
  length: [number, number];
  width: [number, number];
  lanes: readonly number[];
  jitter: number;
  isles: number;
}

const PATTERNS: Partial<Record<RiverForm, BarPattern>> = {
  broad: { gap: [330, 620], length: [100, 190], width: [0.24, 0.38], lanes: [0.12, -0.12], jitter: 0.24, isles: 0.6 },
  braided: { gap: [48, 95], length: [95, 230], width: [0.11, 0.2], lanes: [-0.52, 0.06, 0.55, -0.2, 0.34], jitter: 0.12, isles: 0.85 },
};

const SHOAL_TOP: [number, number] = [-2.6, -1.2];
const ISLE_TOP: [number, number] = [2.5, 7];
const BAR_SLOPE = 0.34;

const LENS = 2.1;

const OUTLINE_WEAR = 11;
const OUTLINE_SCALE = 62;

const BRAID_DEPTH = 6.2;
const BRAID_FADE = 160;

const POINT_DEPTH = 13;

const FORD_REACH = 60;

const THREAD = 14;

const CLEARANCE = 45;
const LEAST_LENGTH = 55;

interface ChannelSample {
  along: number;
  across: number;
  halfWidth: number;
  surface: number;
}

const listChannel = (grid: PlanGrid, water: TerraceWater, index: number, levels: readonly number[]): Map<number, ChannelSample> => {
  const found = new Map<number, ChannelSample & { distance: number }>();
  const { stations } = water.courses[index];

  for (let at = 1; at < stations.length; at++) {
    const [a, b] = [stations[at - 1], stations[at]];
    const [dx, dy] = [b.point[0] - a.point[0], b.point[1] - a.point[1]];
    const length = Math.hypot(dx, dy) || 1;
    const reach = Math.max(a.halfWidth, b.halfWidth);
    const [c0, r0] = grid.toSample(Math.min(a.point[0], b.point[0]) - reach, Math.min(a.point[1], b.point[1]) - reach);
    const [c1, r1] = grid.toSample(Math.max(a.point[0], b.point[0]) + reach, Math.max(a.point[1], b.point[1]) + reach);

    for (let row = Math.max(0, Math.ceil(r0)); row <= Math.min(grid.height - 1, r1); row++) {
      for (let column = Math.max(0, Math.ceil(c0)); column <= Math.min(grid.width - 1, c1); column++) {
        const [x, y] = grid.toWorld(column, row);
        const share = Math.min(1, Math.max(0, ((x - a.point[0]) * dx + (y - a.point[1]) * dy) / length ** 2));
        const [ox, oy] = [x - a.point[0] - dx * share, y - a.point[1] - dy * share];
        const distance = Math.hypot(ox, oy);
        const halfWidth = a.halfWidth + (b.halfWidth - a.halfWidth) * share;
        const sample = row * grid.width + column;

        if (distance <= halfWidth && distance < (found.get(sample)?.distance ?? Infinity)) {
          found.set(sample, { along: a.along + length * share, across: Math.sign(dx * oy - dy * ox) * distance, halfWidth, surface: getRiverSurface(levels, water, water.layers[index][share < 0.5 ? at - 1 : at]), distance });
        }
      }
    }
  }
  return found;
};

export interface Bar {
  along: number;
  across: number;
  length: number;
  width: number;
  top: number;
}

export const measureInBar = (bar: Bar, along: number, across: number, wear = 0): number => {
  const share = Math.abs(along - bar.along) / bar.length;
  const body = 1 - share ** LENS;

  return body <= 0 ? -Infinity : bar.width * body + wear * Math.sqrt(body) - Math.abs(across - bar.across) - (1 - body) * POINT_DEPTH;
};

export const layBars = (grid: PlanGrid, water: TerraceWater, levels: readonly number[], heights: Float32Array, seed: number, tidal: ReadonlyMap<number, number> = new Map()): void => {
  water.courses.forEach((course, index) => {
    if (course.form !== 'broad' && course.form !== 'braided') {
      return;
    }
    const pattern = PATTERNS[course.form]!;
    const { stations } = course;
    const random = createRandom(seed, 0xba5 + index);
    const total = stations[stations.length - 1].along;
    const between = ([low, high]: readonly [number, number]) => low + (high - low) * random.next();
    const estuary = stations[tidal.get(index) ?? stations.length]?.along ?? Infinity;
    const others = water.courses.filter((_, other) => other !== index).flatMap((other) => [other.stations[0], other.stations[other.stations.length - 1]]);
    const isByOther = ([x, y]: WorldPoint, reach: number) => others.some(({ point, halfWidth }) => Math.hypot(point[0] - x, point[1] - y) < halfWidth + reach);
    const kept: [number, number][] = [
      [-Infinity, 0],
      [Math.min(total, estuary), Infinity],
      ...water.fords.filter((ford) => ford.course === index).map((ford): [number, number] => [stations[ford.station].along - ford.halfLength - FORD_REACH, stations[ford.station].along + ford.halfLength + FORD_REACH]),
      ...water.bridges.filter((bridge) => bridge.course === index).map((bridge): [number, number] => [stations[bridge.station].along - 70, stations[bridge.station].along + 70]),
      ...stations.flatMap((station, at): [number, number][] => (at && water.layers[index][at] !== water.layers[index][at - 1] ? [[stations[at - 1].along, station.along]] : [])),
      ...stations.filter(({ point, halfWidth }) => isByOther(point, halfWidth)).map(({ along }): [number, number] => [along - STATION_STEP, along + STATION_STEP]),
    ];
    const getRoom = (along: number) => Math.min(...kept.map(([from, to]) => Math.max(from - along, along - to)));
    const bars: Bar[] = [];

    for (let along = between(pattern.gap), lane = 0; along < total; along += between(pattern.gap), lane++) {
      const { halfWidth } = stations.reduce((best, each) => (Math.abs(each.along - along) < Math.abs(best.along - along) ? each : best));
      const width = between(pattern.width) * halfWidth;
      const length = Math.min(between(pattern.length), getRoom(along) - CLEARANCE);
      const across = Math.max(width + THREAD - halfWidth * 0.85, Math.min(halfWidth * 0.85 - width - THREAD, (pattern.lanes[lane % pattern.lanes.length] + (random.next() - 0.5) * 2 * pattern.jitter) * halfWidth));
      const top = between(random.next() < pattern.isles ? ISLE_TOP : SHOAL_TOP);

      if (length >= LEAST_LENGTH && bars.every((bar) => Math.abs(bar.along - along) > bar.length + length || Math.abs(bar.across - across) > (bar.width + width) * 0.8 + THREAD)) {
        bars.push({ along, across, length, width, top });
      }
    }
    for (const [at, { along, across, surface }] of listChannel(grid, water, index, levels)) {
      const point = grid.toWorld(at % grid.width, Math.floor(at / grid.width));
      const wear = (getFractalNoise(point[0], point[1], OUTLINE_SCALE, seed ^ 0xba2, 2) - 0.5) * 2 * OUTLINE_WEAR;
      let raised = heights[at];

      if (course.form === 'braided') {
        raised += Math.max(0, surface - BRAID_DEPTH - raised) * smoothstep(0, BRAID_FADE, getRoom(along));
      }
      for (const bar of bars) {
        const inside = measureInBar(bar, along, across, wear);

        if (inside > -40) {
          raised = Math.max(raised, surface + Math.min(bar.top, inside * BAR_SLOPE + Math.min(0, bar.top)));
        }
      }
      heights[at] = raised;
    }
  });
};
