import type { PlanGrid } from '../plan/planGrid';
import { CELL_SIZE } from '../../../formats/map/mapGround';
import { forEachInDisc } from '../plan/planTerraces';
import type { TerraceLake } from '../plan/planWaterLayers';
import { WATER_BELOW_BANK } from './carveWater';
import { createRandom, getFractalNoise, smoothstep } from '../noise';

const SEA_PER_ISLE = 14_000;
const MOST_ISLES = 7;
const WIDE_SEA_STRIP = 9;
const RADIUS: [number, number] = [8, 21];
const CLEARANCE = 13;
const RISE: [number, number] = [22, 62];
const ROUGHNESS = 0.5;
const ROUGH_SCALE = 90;
const RAGGEDNESS = 0.75;
const RAGGED_SCALE = 170;

interface Isle {
  column: number;
  row: number;
  radius: number;
  rise: number;
}

const placeIsles = (grid: PlanGrid, wet: Uint8Array, fromLand: Float32Array, seed: number, isWide: boolean): Isle[] => {
  const { width, height, border } = grid;
  const random = createRandom(seed, 0x151e);
  const wanted = Math.min(MOST_ISLES, Math.round(wet.reduce((sum, value) => sum + value, 0) / SEA_PER_ISLE));
  const isles: Isle[] = [];

  for (let attempt = 0; attempt < 400 && isles.length < wanted; attempt++) {
    const radius = RADIUS[0] + (RADIUS[1] - RADIUS[0]) * random.next() ** 1.6 * (1 - attempt / 500);
    const column = border + Math.floor(random.next() * (width - 2 * border));
    const row = border + Math.floor(random.next() * (height - 2 * border));
    const at = row * width + column;
    const toEdge = Math.min(column, row, width - 1 - column, height - 1 - row) - border;

    if (!wet[at] || fromLand[at] < radius + CLEARANCE || (isWide && fromLand[at] > radius + CLEARANCE + WIDE_SEA_STRIP) || toEdge < radius * 0.5 || isles.some((isle) => Math.hypot(isle.column - column, isle.row - row) < isle.radius + radius + 2 * CLEARANCE)) {
      continue;
    }
    const rise = RISE[0] + ((RISE[1] - RISE[0]) * (radius - RADIUS[0])) / (RADIUS[1] - RADIUS[0]);

    isles.push({ column, row, radius, rise });
    for (let skerry = Math.floor(random.next() * 3); skerry > 0; skerry--) {
      const angle = random.next() * Math.PI * 2;
      const own = 3 + random.next() * 3;
      const away = radius + own + 3 + random.next() * 5;

      isles.push({ column: column + Math.cos(angle) * away, row: row + Math.sin(angle) * away, radius: own, rise: rise * 0.35 });
    }
  }
  return isles;
};

export const raiseIsles = (heights: Float32Array, grid: PlanGrid, wet: Uint8Array, fromLand: Float32Array, surface: number, seed: number, landRise = 0, isWide = false): void => {
  const { width, height } = grid;
  const taller = Math.max(1, landRise / RISE[1]);

  for (const { column, row, radius, rise: ownRise } of placeIsles(grid, wet, fromLand, seed, isWide)) {
    const rise = ownRise * taller;
    const reach = Math.ceil(radius * 1.8 + 6);

    for (let y = Math.max(0, Math.floor(row - reach)); y <= Math.min(height - 1, row + reach); y++) {
      for (let x = Math.max(0, Math.floor(column - reach)); x <= Math.min(width - 1, column + reach); x++) {
        const at = y * width + x;
        const world = grid.toWorld(x, y);
        const ragged = 1 + (getFractalNoise(...world, RAGGED_SCALE, seed ^ 0x51e, 3) - 0.5) * 2 * RAGGEDNESS;
        const share = Math.hypot(x - column, y - row) / Math.max(1, radius * ragged);
        const rough = 1 + (getFractalNoise(...world, ROUGH_SCALE, seed ^ 0x15e, 3) - 0.5) * 2 * ROUGHNESS;
        const ground = surface + rise * rough * (1 - smoothstep(0.3, 1, share)) - Math.max(0, share - 1) * radius * 2.5;

        if (ground > heights[at]) {
          heights[at] = ground;
          wet[at] = ground > surface ? 0 : wet[at];
        }
      }
    }
  }
};

const LAKE_ISLE_RISE: [number, number] = [10, 24];
const LAKE_ISLE_SHORE = 0.3;

export const raiseLakeIsles = (grid: PlanGrid, lakes: readonly TerraceLake[], levels: readonly number[], heights: Float32Array, seed: number): void =>
  lakes.forEach(({ centre, isle, layer }) => {
    if (!isle) {
      return;
    }
    const surface = levels[layer] - WATER_BELOW_BANK;
    const random = createRandom(seed, Math.round(centre[0]) ^ 0x15e2);
    const rise = LAKE_ISLE_RISE[0] + (LAKE_ISLE_RISE[1] - LAKE_ISLE_RISE[0]) * random.next();

    forEachInDisc(grid, centre, isle * 1.9, (at, distance) => {
      const [x, y] = grid.toWorld(at % grid.width, Math.floor(at / grid.width));
      const edge = isle * (1 + (getFractalNoise(x, y, Math.max(8 * CELL_SIZE, isle), seed ^ 0x15f, 3) - 0.5) * 1.1);
      const inside = edge - distance;

      if (heights[at] < surface) {
        heights[at] = Math.max(heights[at], surface + (inside > 0 ? rise * (1 - Math.exp((-inside * LAKE_ISLE_SHORE) / rise)) + 1 : inside * LAKE_ISLE_SHORE - 1.5));
      }
    });
  });
