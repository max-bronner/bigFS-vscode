import { CELL_SIZE } from '../../../formats/map/mapGround';
import type { LayoutAnchors } from '../layoutAnchors';
import { smoothstep } from '../noise';
import { blurField, measureChamfer, type PlanGrid } from '../plan/planGrid';
import { NATURAL_SHARES, sampleNaturalField } from '../plan/naturalFields';
import type { MountainLevel } from '../archetypes/archetypeTypes';

export const MOUNTAIN_BANDS: Record<MountainLevel, [number, number]> = { low: [60, 120], medium: [120, 250], high: [250, 500] };

const FOOT_REACH = 40;
const FOOT_SHARE = 0.25;

const CREST_REACH = 320;

const SPINE_REACH = 25;
const LEAST_SPINE = 6;

const WARP = 90;

export const MESA_HEIGHTS: [number, number] = [70, 110];

const MESA_EDGE = 15;

const MESA_FOOT_SHARE = 0.12;
const MESA_APRON = 0.12;

const MESA_ROUNDING = 4;

const MESA_OUTLINE: [number, number] = [0.22, 0.62];

const MESA_FLANK: [number, number] = [0.05, 0.28];

const MESA_GULLY = 0.6;
const MESA_LEDGE_SHARE = 0.38;

const OUTLINE_SCALE = 170;
const FLANK_SCALE = 220;
const GULLY_SCALE = 60;

const MESA_ROLL = 6;

const RIDGE_SCALE = 520;
const SUMMIT_SCALE = 900;

export interface MountainInput {
  grid: PlanGrid;
  anchors: LayoutAnchors;
  wild: Uint8Array;
  level: MountainLevel;
  seed: number;
  mesas?: Uint8Array;
}

export const raiseMountains = (heights: Float32Array, input: MountainInput): Uint8Array => {
  const { grid, anchors, wild, level, seed, mesas } = input;
  const { width, height } = grid;
  const count = width * height;
  const [least, most] = MOUNTAIN_BANDS[level];
  const inside = measureChamfer(wild, width, height, 0);
  const spine = measureLocalMax(inside, width, height, SPINE_REACH);
  const ridges = sampleNaturalField(grid, anchors, { scale: RIDGE_SCALE, seed: seed ^ 0x7e11, octaves: 3, isRidged: true }, NATURAL_SHARES.mountains);
  const summits = sampleNaturalField(grid, anchors, { scale: SUMMIT_SCALE, seed: seed ^ 0x19c3, octaves: 2 }, NATURAL_SHARES.mountains);
  const [shiftX, shiftY] = measureWarp(grid, anchors, seed);
  const mesaShares = mesas ? shapeMesas(input, inside, shiftX, shiftY) : undefined;
  const flat = new Uint8Array(count);

  for (let at = 0; at < count; at++) {
    if (!wild[at]) {
      continue;
    }
    const column = at % width;
    const row = (at - column) / width;
    const warpedColumn = Math.min(width - 1, Math.max(0, Math.round(column + shiftX[at])));
    const warpedRow = Math.min(height - 1, Math.max(0, Math.round(row + shiftY[at])));
    const ridge = ridges[warpedRow * width + warpedColumn];
    const reach = inside[at] * CELL_SIZE;

    if (mesaShares && mesas?.[at]) {
      const top = MESA_HEIGHTS[0] + (MESA_HEIGHTS[1] - MESA_HEIGHTS[0]) * summits[at] + (ridge - 0.5) * 2 * MESA_ROLL;
      const rise = top * mesaShares[at] * smoothstep(0, MESA_EDGE, reach);

      heights[at] += rise;
      flat[at] = rise < 0.5 ? 1 : 0;
      continue;
    }
    const peak = least + (most - least) * summits[at];
    const foot = FOOT_SHARE * smoothstep(0, FOOT_REACH, reach);
    const toSpine = inside[at] / Math.max(LEAST_SPINE, spine[at]);
    const rise = Math.max(smoothstep(FOOT_REACH * 0.5, CREST_REACH, reach), smoothstep(0.15, 1, toSpine));
    const body = (1 - FOOT_SHARE) * rise * (0.3 + 0.7 * ridge);

    heights[at] += peak * (foot + body);
  }
  return flat;
};

const shapeMesas = (input: MountainInput, inside: Float32Array, shiftX: Float32Array, shiftY: Float32Array): Float32Array => {
  const { grid, anchors, seed } = input;
  const mesas = input.mesas!;
  const { width, height } = grid;
  const rounded = blurField(Float32Array.from(inside, (distance, at) => (mesas[at] ? distance : 0)), width, height, MESA_ROUNDING);
  const field = (scale: number, salt: number, isRidged = false) => sampleNaturalField(grid, anchors, { scale, seed: seed ^ salt, octaves: 2, isRidged }, NATURAL_SHARES.mountains);
  const outline = field(OUTLINE_SCALE, 0x3b5d);
  const flanks = field(FLANK_SCALE, 0x61e7);
  const ledges = field(FLANK_SCALE * 1.5, 0x2a91);
  const gullies = field(GULLY_SCALE, 0x4c23, true);
  const peaks = measureClusterPeaks(mesas, rounded, width);
  const shares = new Float32Array(mesas.length);

  for (let at = 0; at < mesas.length; at++) {
    if (!mesas[at]) {
      continue;
    }
    const column = at % width;
    const row = (at - column) / width;
    const warped = Math.min(height - 1, Math.max(0, Math.round(row + shiftY[at]))) * width + Math.min(width - 1, Math.max(0, Math.round(column + shiftX[at])));
    const level = rounded[warped] / Math.max(1e-6, peaks[at]);
    const wallTop = MESA_OUTLINE[0] + (MESA_OUTLINE[1] - MESA_OUTLINE[0]) * smoothstep(0.25, 0.75, outline[at]);
    const wallFoot = wallTop - (MESA_FLANK[0] + (MESA_FLANK[1] - MESA_FLANK[0]) * smoothstep(0.3, 0.7, flanks[at]));
    let wall = smoothstep(wallFoot, wallTop, level);

    if (ledges[at] > 1 - MESA_LEDGE_SHARE) {
      wall = 0.45 * smoothstep(0, 0.35, wall) + 0.55 * smoothstep(0.6, 1, wall);
    }
    wall *= 1 - MESA_GULLY * gullies[at] ** 3 * (1 - wall);
    shares[at] = Math.max(MESA_FOOT_SHARE * smoothstep(wallFoot - MESA_APRON, wallFoot, level), wall);
  }
  return shares;
};

const measureClusterPeaks = (mask: Uint8Array, field: Float32Array, width: number): Float32Array => {
  const peaks = new Float32Array(mask.length);
  const seen = new Uint8Array(mask.length);

  for (let first = 0; first < mask.length; first++) {
    if (!mask[first] || seen[first]) {
      continue;
    }
    const cluster = [first];
    let peak = 0;

    seen[first] = 1;
    for (let index = 0; index < cluster.length; index++) {
      const at = cluster[index];
      const column = at % width;

      peak = Math.max(peak, field[at]);
      for (const next of [column < width - 1 ? at + 1 : -1, column > 0 ? at - 1 : -1, at + width, at - width]) {
        if (next >= 0 && next < mask.length && mask[next] && !seen[next]) {
          seen[next] = 1;
          cluster.push(next);
        }
      }
    }
    for (const at of cluster) {
      peaks[at] = peak;
    }
  }
  return peaks;
};

const measureLocalMax = (field: Float32Array, width: number, height: number, reach: number): Float32Array => {
  const rows = new Float32Array(field.length);
  const result = new Float32Array(field.length);

  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      let most = 0;

      for (let at = Math.max(0, column - reach); at <= Math.min(width - 1, column + reach); at++) {
        most = Math.max(most, field[row * width + at]);
      }
      rows[row * width + column] = most;
    }
  }
  for (let column = 0; column < width; column++) {
    for (let row = 0; row < height; row++) {
      let most = 0;

      for (let at = Math.max(0, row - reach); at <= Math.min(height - 1, row + reach); at++) {
        most = Math.max(most, rows[at * width + column]);
      }
      result[row * width + column] = most;
    }
  }
  return result;
};

const measureWarp = (grid: PlanGrid, anchors: LayoutAnchors, seed: number): [Float32Array, Float32Array] => {
  const { width, height } = grid;
  const count = width * height;
  const field = sampleNaturalField(grid, anchors, { scale: 600, seed: seed ^ 0x5a3c, octaves: 2 }, NATURAL_SHARES.mountains);
  let shiftX: Float32Array = new Float32Array(count);
  let shiftY: Float32Array = new Float32Array(count);

  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const at = row * width + column;

      shiftX[at] = field[column < width - 1 ? at + 1 : at] - field[column > 0 ? at - 1 : at];
      shiftY[at] = field[row < height - 1 ? at + width : at] - field[row > 0 ? at - width : at];
    }
  }
  shiftX = blurField(shiftX, width, height, 3);
  shiftY = blurField(shiftY, width, height, 3);
  const squares = shiftX.reduce((sum, value, at) => sum + value * value + shiftY[at] * shiftY[at], 0);
  const scale = squares > 0 ? WARP / CELL_SIZE / Math.sqrt(squares / count) : 0;

  return [shiftX.map((value) => value * scale), shiftY.map((value) => value * scale)];
};
