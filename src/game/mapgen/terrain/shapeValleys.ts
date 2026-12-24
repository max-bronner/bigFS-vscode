import { getFractalNoise, smoothstep } from '../noise';
import { BANK_WIDTH } from '../plan/planLayoutGraph';
import { CELL_SIZE } from '../../../formats/map/mapGround';
import { blurField, measureChamfer, type PlanGrid } from '../plan/planGrid';
import { forEachInDisc } from '../plan/planTerraces';
import type { MapPlan } from '../plan/planMap';
import { holdToShore } from './floodSea';
import { forEachInWater, type TerraceWater } from '../plan/planWaterLayers';

const LIP_TOLERANCE = 6;

const LIP_READINGS = [0, 30, 60];

const LIP_STATIONS = 2;
const LEAST_RUN = 6;

const VALLEY_REACH = 460;

const VALLEY_GRADIENT: [number, number] = [0.3, 1.15];
const VALLEY_STEEPENING = 260;

const GORGE_REACH = 230;
const GORGE_STEEPNESS = 5;

const SPUR_SCALE = 170;

const EMBANKMENT_GRADIENT = 0.5;

const BEACH_REACH = 190;

const BLEND_SHARPNESS = 2.5;

const getSmoothMinimum = (a: number, b: number): number => {
  if (a <= 0 || b <= 0) {
    return 0;
  }
  const [low, high] = a < b ? [a, b] : [b, a];

  return low / (1 + (low / high) ** BLEND_SHARPNESS) ** (1 / BLEND_SHARPNESS);
};

const readHeight = (grid: PlanGrid, heights: Float32Array, x: number, y: number): number => {
  const [column, row] = grid.toSample(x, y);

  return heights[Math.min(grid.height - 1, Math.max(0, Math.round(row))) * grid.width + Math.min(grid.width - 1, Math.max(0, Math.round(column)))];
};

export const alignFalls = (plan: MapPlan, heights: Float32Array, shore: Uint8Array): void => {
  const { grid, water } = plan;

  water.courses.forEach(({ stations }, index) => {
    const levels = water.courseLevels[index];

    if (!water.tidal.has(index)) {
      holdToShore(levels, stations.map(({ point }) => point), shore, plan);
      plan.crossings.bridges.filter((bridge) => bridge.course === index).forEach((bridge) => (bridge.layer = levels[bridge.station]));
    }
    const isInGround = (at: number): boolean => {
      const { point, normal, halfWidth } = stations[at];
      const top = water.levels[levels[at]];

      return [-1, 1].every((side) =>
        LIP_READINGS.every((past) => {
          const reach = side * (halfWidth + BANK_WIDTH + past);

          return readHeight(grid, heights, point[0] + normal[0] * reach, point[1] + normal[1] * reach) >= top - LIP_TOLERANCE;
        }),
      );
    };

    for (let at = 1; at < stations.length; at++) {
      if (levels[at] === levels[at - 1]) {
        continue;
      }
      const isFallingOn = levels[at - 1] > levels[at];
      const step = isFallingOn ? -1 : 1;
      const first = isFallingOn ? at - 1 : at;
      const upper = levels[first];
      const lower = levels[first - step];
      const run: number[] = [];

      for (let each = first; each >= 0 && each < stations.length && levels[each] === upper; each += step) {
        run.push(each);
      }
      const lip = run.findIndex((_, start) => start + LIP_STATIONS <= run.length && run.slice(start, start + LIP_STATIONS).every(isInGround));
      const sunk = lip < 0 || run.length - lip < LEAST_RUN ? run : run.slice(0, lip);

      sunk.forEach((each) => (levels[each] = lower));
    }
  });
};

const UNREACHED = -1e6;

const LEVEL_BLUR = 10;
const LEVEL_BLUR_REACH = 110;

export const shapeValleys = (plan: MapPlan, heights: Float32Array, water: TerraceWater, seed: number, seaWet?: Uint8Array, still?: Uint8Array): void => {
  const { grid, terraces } = plan;
  const { width, height } = grid;
  const { levels } = plan.water;
  const distances = new Float32Array(width * height).fill(UNREACHED);
  const tops = new Float32Array(width * height);
  const reached = new Float32Array(width * height);

  forEachInWater(grid, water, VALLEY_REACH, (at, distance, level) => {
    distances[at] = distance;
    tops[at] = levels[level];
    reached[at] = 1;
  });
  const blurredTops = blurField(tops, width, height, LEVEL_BLUR);
  const blurredReach = blurField(reached, width, height, LEVEL_BLUR);

  const isGorge = new Uint8Array(width * height);

  water.courses
    .filter(({ form }) => form === 'gorge')
    .forEach(({ stations }) => stations.forEach(({ point, halfWidth }) => forEachInDisc(grid, point, halfWidth + BANK_WIDTH + GORGE_REACH, (at) => (isGorge[at] = 1))));
  const toSea = seaWet?.some((value) => value) ? measureChamfer(seaWet, width, height, 1) : undefined;

  for (let at = 0; at < heights.length; at++) {
    const distance = distances[at];

    if (seaWet?.[at] || still?.[at]) {
      continue;
    }
    if (distance <= 0) {
      if (distances[at] !== UNREACHED) {
        heights[at] = Math.min(heights[at], tops[at]);
      }
      continue;
    }
    const top = tops[at] + (blurredTops[at] / blurredReach[at] - tops[at]) * smoothstep(0, LEVEL_BLUR_REACH, distance);
    const rise = heights[at] - top;

    if (rise > 0 && !terraces.wild[at]) {
      continue;
    }
    if (rise < 0) {
      const inland = toSea ? smoothstep(0, BEACH_REACH, toSea[at] * CELL_SIZE) : 1;

      heights[at] += (top - getSmoothMinimum(-rise, distance * EMBANKMENT_GRADIENT) - heights[at]) * inland;
      continue;
    }
    const [x, y] = grid.toWorld(at % width, Math.floor(at / width));
    const spur = Math.min(1, Math.max(0, 0.5 + (getFractalNoise(x, y, SPUR_SCALE, seed ^ 0x7a11, 3) - 0.5) * 2.4));
    const gradient = (VALLEY_GRADIENT[0] + (VALLEY_GRADIENT[1] - VALLEY_GRADIENT[0]) * spur) * (isGorge[at] ? GORGE_STEEPNESS : 1);

    heights[at] = top + getSmoothMinimum(rise, distance * gradient * (1 + distance / VALLEY_STEEPENING));
  }
};
