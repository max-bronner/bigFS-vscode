import { CELL_SIZE } from '../../../formats/map/mapGround';
import type { WorldPoint } from '../layoutAnchors';
import { getFractalNoise, getValueNoise, smoothstep } from '../noise';
import type { PlanGrid } from '../plan/planGrid';
import { measureChamfer } from '../plan/planGrid';
import type { MapPlan } from '../plan/planMap';
import { forEachInDisc } from '../plan/planTerraces';
import type { WaterCourse } from '../plan/planWaterCourses';
import { forEachInWater, type TerraceWater } from '../plan/planWaterLayers';
import { BED_SHAPES, SHALLOW_RIVER, type RiverNature } from '../plan/riverNature';

const STRETCH_SCALE = 850;

const SIDE_SCALE = 620;
const WALL_SHARES = { cut: 0.72, dale: 0.12 } as const;

const DALE_RUN: readonly [number, number] = [150, 330];

const FORD_DALE = 170;
const BRIDGE_LEVEL = 230;

const STREAM_DALE = 90;

const MERGED_FADE = 90;
const MERGED_RUN = 100;

const DALE_TOLERANCE: readonly [number, number] = [5, 2.4];

const WALL_RUN: readonly [number, number] = [13, 30];
const WALL_FROM: readonly [number, number] = [4, 10];
const WALL_SCALE = 110;

const BEND_REACH = 3;
const SHARP_BEND = 0.9;

const MOST_SKEW = 0.7;

const SMALL_POOL = 150;
const JOINED = 60;

const LAKE_LAND = 40;

const LEAST_BED = 32;

export const getStretch = (x: number, y: number, seed: number): number => smoothstep(0.44, 0.56, getFractalNoise(x, y, STRETCH_SCALE, seed ^ 0x57e7, 2));

export const measureBends = ({ stations }: Pick<WaterCourse, 'stations'>): number[] =>
  stations.map((_, at) => {
    const headingAt = (station: number) => {
      const a = stations[Math.max(0, station - 1)].point;
      const b = stations[Math.min(stations.length - 1, station + 1)].point;

      return Math.atan2(b[1] - a[1], b[0] - a[0]);
    };
    const turn = headingAt(Math.min(stations.length - 1, at + BEND_REACH)) - headingAt(Math.max(0, at - BEND_REACH));

    return Math.atan2(Math.sin(turn), Math.cos(turn));
  });

export interface BedInput {
  nature: RiverNature;
  across: number;
  halfWidth: number;
  bend: number;
  ford: number;
  fordDepth: number;
  edge: number;
  seed: number;
}

export const getBedDepth = ([x, y]: WorldPoint, { nature, across, halfWidth, bend, ford, fordDepth, edge, seed }: BedInput): number => {
  const stretch = getStretch(x, y, seed);
  const [first, second] = nature.materials.map((material) => BED_SHAPES[material]);
  const blend = (get: (shape: typeof first) => number) => get(first) + (get(second) - get(first)) * stretch;
  const pool = getValueNoise(x, y, 260, seed ^ 0x6b3);
  const [least, most] = nature.isShallow ? SHALLOW_RIVER : [blend((shape) => shape.depth[0]), blend((shape) => shape.depth[1])];
  const depth = least + (most - least) * pool;
  const deepest = Math.max(-MOST_SKEW, Math.min(MOST_SKEW, (-bend / SHARP_BEND) * blend((shape) => shape.skew))) * (1 - ford);
  const share = Math.max(-1, Math.min(1, across / Math.max(1, halfWidth)));
  const toBank = share < deepest ? (deepest - share) / (1 + deepest) : (share - deepest) / (1 - deepest);
  const flatness = blend((shape) => shape.flatness) + 6 * ford;
  const trough = 1 - toBank ** flatness;
  const rough = (getFractalNoise(x, y, blend((shape) => shape.roughScale), seed ^ 0x9a3, 2) - 0.5) * 2 * blend((shape) => shape.rough) * (nature.isShallow ? 0.35 : 1);
  const own = edge + (depth - edge + rough * (1 - ford)) * trough;

  return Math.max(edge * 0.8, own + (edge + (fordDepth - edge) * trough - own) * ford);
};

export const getWallRun = ([x, y]: WorldPoint, wall: number, bankWidth: number, seed: number): number => {
  const steep = WALL_RUN[0] + (WALL_RUN[1] - WALL_RUN[0]) * getValueNoise(x, y, WALL_SCALE, seed ^ 0x3a11);

  return bankWidth + (steep - bankWidth) * smoothstep(WALL_FROM[0], WALL_FROM[1], wall);
};

export interface SunkWater {
  levels: number[];
  lakes: number[];
  dales: Float32Array;
}

export const sinkWater = (plan: MapPlan, water: TerraceWater, nature: RiverNature, seed: number): SunkWater | undefined => {
  const { grid, terraces } = plan;
  const { width, height } = grid;
  const joined = water.lakes.map(({ centre, radius }) => water.courses.some(({ stations }) => stations.some(({ point, halfWidth }) => Math.hypot(point[0] - centre[0], point[1] - centre[1]) < radius + halfWidth + JOINED)));
  const held = new Set([...plan.water.lakes.map(({ level }) => level), ...water.lakes.flatMap((lake, at) => (joined[at] && (lake.radius > SMALL_POOL || lake.isMarsh || lake.isle || lake.opensTo !== undefined) ? [lake.layer] : []))]);

  if (plan.water.seas.length) {
    held.add(0);
  }
  const levels = plan.water.levels.map((top, level) => (held.has(level) ? 0 : Math.max(0, Math.min(nature.sunk, Math.round(top - LEAST_BED)))));

  if (nature.sides === 'level' || !levels.some((sunk) => sunk)) {
    return undefined;
  }
  const toMerged = measureChamfer(terraces.merged, width, height, 1);
  const toWild = measureChamfer(terraces.wild, width, height, 1);
  const near = (points: readonly { point: WorldPoint; reach: number }[]) => {
    const share = new Float32Array(width * height);

    points.forEach(({ point, reach }) => forEachInDisc(grid, point, reach * 2, (at, distance) => (share[at] = Math.max(share[at], 1 - smoothstep(reach, reach * 2, distance)))));
    return share;
  };
  const fords = near(water.fords.map(({ point, halfLength, course, station }) => ({ point, reach: halfLength + water.courses[course].stations[station].halfWidth + FORD_DALE })));
  const bridges = near(water.bridges.map(({ point }) => ({ point, reach: BRIDGE_LEVEL })));
  const streams = near([
    ...water.courses.flatMap(({ kind, stations }) => (kind === 'stream' ? stations.map(({ point, halfWidth }) => ({ point, reach: halfWidth + STREAM_DALE })) : [])),
    ...water.lakes.filter((_, at) => joined[at]).map(({ centre, radius }) => ({ point: centre, reach: radius + STREAM_DALE })),
  ]);
  const passed = near(water.lakes.filter((_, at) => !joined[at]).map(({ centre, radius }) => ({ point: centre, reach: radius + LAKE_LAND })));
  const walls = WALL_SHARES[nature.sides];
  const dales = Float32Array.from(fords, (ford, at) => {
    const [x, y] = grid.toWorld(at % width, Math.floor(at / width));
    const own = smoothstep(walls - 0.12, walls + 0.12, 0.5 + (getFractalNoise(x, y, SIDE_SCALE, seed ^ 0xda1e, 2) - 0.5) * 1.9);
    const open = Math.min(1, (toMerged[at] * CELL_SIZE) / MERGED_FADE) * Math.min(1, (toWild[at] * CELL_SIZE) / MERGED_FADE);

    return Math.max(own * open, ford, streams[at]) * (1 - bridges[at]) * (1 - passed[at]);
  });

  return { levels, lakes: water.lakes.map(({ layer }, at) => (joined[at] ? levels[layer] : 0)), dales };
};

export const openDales = (plan: MapPlan, heights: Float32Array, water: TerraceWater, sunk: SunkWater, seaWet: Uint8Array, seed: number): void => {
  const { grid, terraces } = plan;
  const toMerged = measureChamfer(terraces.merged, grid.width, grid.height, 1);

  forEachInWater(grid, { ...water, lakes: water.lakes.filter((_, at) => sunk.lakes[at]) }, DALE_RUN[1], (at, distance, level) => {
    const depth = sunk.levels[level] * sunk.dales[at];

    if (distance <= 0 || !depth || seaWet[at] || terraces.wild[at]) {
      return;
    }
    const [x, y] = grid.toWorld(at % grid.width, Math.floor(at / grid.width));
    const own = DALE_RUN[0] + (DALE_RUN[1] - DALE_RUN[0]) * getFractalNoise(x, y, 420, seed ^ 0xda2, 2);
    const run = MERGED_RUN + (own - MERGED_RUN) * smoothstep(0, DALE_RUN[1], toMerged[at] * CELL_SIZE);
    const off = Math.abs(heights[at] - plan.water.levels[level]);
    const share = (1 - smoothstep(0, run, distance)) * (1 - smoothstep(DALE_TOLERANCE[0], DALE_TOLERANCE[0] + DALE_TOLERANCE[1] * sunk.levels[level], off));

    heights[at] -= depth * share;
  });
};

export const readField = (grid: PlanGrid, field: Float32Array, [x, y]: WorldPoint): number => {
  const [column, row] = grid.toSample(x, y);

  return field[Math.min(grid.height - 1, Math.max(0, Math.round(row))) * grid.width + Math.min(grid.width - 1, Math.max(0, Math.round(column)))];
};
