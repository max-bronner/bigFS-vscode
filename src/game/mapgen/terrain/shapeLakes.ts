import { CELL_SIZE } from '../../../formats/map/mapGround';
import type { WorldPoint } from '../layoutAnchors';
import { createRandom, getFractalNoise, getValueNoise, hashPoint, smoothstep } from '../noise';
import { blurField, type PlanGrid } from '../plan/planGrid';

export interface LakeWater {
  column: number;
  row: number;
  width: number;
  height: number;
  wet: Uint8Array;
}

export interface LakeShapeInput {
  centre: WorldPoint;
  radius: number;
  top: number;
  reach: number;
  margin: number;
  seed: number;
}

const MAIN_SIZE = 0.55;
const ELONGATION: [number, number] = [1.3, 2.1];

const VALLEY_CONTRAST = 40;
const VALLEY_ELONGATION = 0.4;

const ARMS: [number, number] = [2, 4];

const ARM_SIZE: [number, number] = [0.26, 0.42];
const ARM_OFFSET: [number, number] = [0.6, 0.95];
const ARM_ELONGATION: [number, number] = [1.6, 2.8];

const ARM_REACH = 1.2;

const WARP = 0.4;
const WARP_SCALE = 0.8;

const LEAST_WARP_SCALE = 110;

const COVES = 0.32;
const COVE_SCALE = 0.35;

const LARGE_RADIUS = 200;
const WEAR = 0.3;
const WEAR_SCALE = 260;
const SHOAL_FROM = 0.72;

const ROUNDING = 0.010;
const ROUNDING_SAMPLES: [number, number] = [2, 5];

const GROUND_WEIGHT = 2;
const GROUND_RANGE = 20;

const AREA_SHARE = 0.85;

const DIRECTIONS = 16;

export const floodBasin = (depth: Float32Array, allowed: Uint8Array, wanted: number): Uint8Array => {
  const depths: number[] = [];

  allowed.forEach((value, at) => {
    if (value) {
      depths.push(depth[at]);
    }
  });
  const wet = new Uint8Array(depth.length);

  if (!depths.length || wanted < 1) {
    return wet;
  }
  depths.sort((a, b) => b - a);
  const level = depths[Math.min(depths.length, Math.round(wanted)) - 1];

  allowed.forEach((value, at) => {
    wet[at] = value && depth[at] >= level ? 1 : 0;
  });
  return wet;
};

const labelBodies = (wet: Uint8Array, width: number, height: number): { labels: Int32Array; sizes: number[] } => {
  const labels = new Int32Array(wet.length);
  const sizes = [0];
  const stack: number[] = [];

  for (let first = 0; first < wet.length; first++) {
    if (!wet[first] || labels[first]) {
      continue;
    }
    const label = sizes.length;

    sizes.push(0);
    labels[first] = label;
    stack.push(first);
    while (stack.length) {
      const at = stack.pop()!;
      const column = at % width;

      sizes[label]++;
      for (const next of [column > 0 ? at - 1 : -1, column < width - 1 ? at + 1 : -1, at >= width ? at - width : -1, at + width < width * height ? at + width : -1]) {
        if (next >= 0 && wet[next] && !labels[next]) {
          labels[next] = label;
          stack.push(next);
        }
      }
    }
  }
  return { labels, sizes };
};

const fillIslands = (wet: Uint8Array, width: number, height: number): Uint8Array => {
  const reached = new Uint8Array(wet.length);
  const stack: number[] = [];
  const reach = (at: number) => {
    if (!wet[at] && !reached[at]) {
      reached[at] = 1;
      stack.push(at);
    }
  };

  for (let column = 0; column < width; column++) {
    reach(column);
    reach((height - 1) * width + column);
  }
  for (let row = 0; row < height; row++) {
    reach(row * width);
    reach(row * width + width - 1);
  }
  while (stack.length) {
    const at = stack.pop()!;
    const column = at % width;

    if (column > 0) {reach(at - 1);}
    if (column < width - 1) {reach(at + 1);}
    if (at >= width) {reach(at - width);}
    if (at + width < wet.length) {reach(at + width);}
  }
  return Uint8Array.from(wet, (value, at) => (value || !reached[at] ? 1 : 0));
};

export const keepBodies = (wet: Uint8Array, width: number, height: number, least: number, share = 0): Uint8Array => {
  const { labels, sizes } = labelBodies(wet, width, height);
  const fewest = Math.max(least, share * Math.max(...sizes));

  return fillIslands(
    Uint8Array.from(labels, (label) => (label && sizes[label] >= fewest ? 1 : 0)),
    width,
    height,
  );
};

const OXBOW_LINE = 0.78;
const OXBOW_WIDTH = 0.21;
const OXBOW_BEND = 2.25;

export const shapeOxbow = ({ centre, radius, margin, seed }: Pick<LakeShapeInput, 'centre' | 'radius' | 'margin' | 'seed'>, opensTo: number, grid: Pick<PlanGrid, 'width' | 'height' | 'toSample' | 'toWorld'>): LakeWater => {
  const reach = radius + margin;
  const [column, row] = grid.toSample(centre[0] - reach, centre[1] - reach).map((value) => Math.max(0, Math.floor(value)));
  const [right, top] = grid.toSample(centre[0] + reach, centre[1] + reach);
  const width = Math.max(1, Math.min(grid.width - 1, Math.ceil(right)) - column + 1);
  const height = Math.max(1, Math.min(grid.height - 1, Math.ceil(top)) - row + 1);
  const wet = new Uint8Array(width * height);

  for (let at = 0; at < wet.length; at++) {
    const [x, y] = grid.toWorld(column + (at % width), row + Math.floor(at / width));
    const [dx, dy] = [x - centre[0], y - centre[1]];
    const turn = Math.atan2(dy, dx) - opensTo - Math.PI;
    const bend = Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) / OXBOW_BEND;
    const worn = (getFractalNoise(x, y, radius * 0.6, seed ^ 0x0b0, 2) - 0.5) * 0.16;
    const taper = bend < 1 ? Math.sqrt(1 - bend * bend) : 0;

    wet[at] = taper > 0 && Math.abs(Math.hypot(dx, dy) / radius - OXBOW_LINE + worn) < OXBOW_WIDTH * taper ? 1 : 0;
  }
  return { column, row, width, height, wet: keepBodies(wet, width, height, 1, 0.9) };
};

export const shapeLake = (input: LakeShapeInput, grid: Pick<PlanGrid, 'width' | 'height' | 'toSample' | 'toWorld'>, heights: Float32Array): LakeWater => {
  const { centre, radius, top, reach, margin } = input;
  const random = createRandom(hashPoint(Math.round(centre[0]), Math.round(centre[1]), input.seed), 0x1a4e);
  const groundAt = ([x, y]: WorldPoint) => {
    const [column, row] = grid.toSample(x, y);

    return heights[Math.min(grid.height - 1, Math.max(0, Math.round(row))) * grid.width + Math.min(grid.width - 1, Math.max(0, Math.round(column)))];
  };
  const ring = Array.from({ length: DIRECTIONS }, (_, at) => {
    const angle = (2 * Math.PI * at) / DIRECTIONS;

    return groundAt([centre[0] + Math.cos(angle) * radius * 1.5, centre[1] + Math.sin(angle) * radius * 1.5]);
  });
  const pairs = ring.slice(0, DIRECTIONS / 2).map((height, at) => height + ring[at + DIRECTIONS / 2]);
  const lowest = pairs.indexOf(Math.min(...pairs));
  const contrast = (Math.max(...pairs) - Math.min(...pairs)) / 2;
  const axisAngle = (Math.PI * lowest) / (DIRECTIONS / 2) + (random.next() - 0.5) * 0.3;
  const elongation = ELONGATION[0] + (ELONGATION[1] - ELONGATION[0]) * random.next() + VALLEY_ELONGATION * Math.min(1, contrast / VALLEY_CONTRAST);
  const between = (range: readonly [number, number]) => range[0] + (range[1] - range[0]) * random.next();
  const basins = [{ centre: [0, 0] as WorldPoint, angle: axisAngle, long: radius * MAIN_SIZE * Math.sqrt(elongation), short: (radius * MAIN_SIZE) / Math.sqrt(elongation) }];
  const arms = ARMS[0] + (random.nextUint32() % (ARMS[1] - ARMS[0] + 1));

  for (let arm = 0; arm < arms; arm++) {
    const angle = axisAngle + (arm % 2 ? Math.PI : 0) + (random.next() - 0.5) * 2.2;
    const size = radius * between(ARM_SIZE);
    const stretch = between(ARM_ELONGATION);
    const long = size * Math.sqrt(stretch);
    const offset = Math.min(radius * between(ARM_OFFSET), radius * ARM_REACH - long);

    basins.push({ centre: [Math.cos(angle) * offset, Math.sin(angle) * offset], angle, long, short: size / Math.sqrt(stretch) });
  }
  const seeds = [random.nextUint32(), random.nextUint32(), random.nextUint32()];
  const warpScale = Math.max(radius * WARP_SCALE, LEAST_WARP_SCALE);

  const [c0, r0] = grid.toSample(centre[0] - reach - margin, centre[1] - reach - margin);
  const [c1, r1] = grid.toSample(centre[0] + reach + margin, centre[1] + reach + margin);
  const column = Math.max(0, Math.floor(c0));
  const row = Math.max(0, Math.floor(r0));
  const width = Math.max(1, Math.min(grid.width - 1, Math.ceil(c1)) - column + 1);
  const height = Math.max(1, Math.min(grid.height - 1, Math.ceil(r1)) - row + 1);
  const depth = new Float32Array(width * height).fill(-radius * 0.5);
  const allowed = new Uint8Array(width * height);
  let deepest = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * width + x;
      const point = grid.toWorld(column + x, row + y);
      const dx = point[0] - centre[0];
      const dy = point[1] - centre[1];

      if (Math.hypot(dx, dy) > reach) {
        continue;
      }
      const wx = dx + (getValueNoise(point[0], point[1], warpScale, seeds[0]) - 0.5) * 2 * WARP * radius;
      const wy = dy + (getValueNoise(point[0], point[1], warpScale, seeds[1]) - 0.5) * 2 * WARP * radius;
      const inside = Math.min(
        ...basins.map(({ centre: [cx, cy], angle, long, short }) => {
          const along = (wx - cx) * Math.cos(angle) + (wy - cy) * Math.sin(angle);
          const across = -(wx - cx) * Math.sin(angle) + (wy - cy) * Math.cos(angle);

          return Math.hypot(along / long, across / short);
        }),
      );
      const cove = (getValueNoise(point[0], point[1], radius * COVE_SCALE, seeds[2]) - 0.5) * 2 * COVES * radius;
      const lower = Math.min(GROUND_RANGE, Math.max(-GROUND_RANGE, top - heights[(row + y) * grid.width + column + x]));

      const worn =
        radius < LARGE_RADIUS
          ? 0
          : (getFractalNoise(point[0], point[1], WEAR_SCALE, seeds[2] ^ 0x3e4, 3) - 0.5) * 2 * WEAR * radius - radius * smoothstep(SHOAL_FROM, 1, Math.hypot(dx, dy) / reach);

      depth[at] = (1 - inside) * radius + cove + worn + lower * GROUND_WEIGHT;
      allowed[at] = 1;
      if (deepest < 0 || depth[at] > depth[deepest]) {
        deepest = at;
      }
    }
  }
  const rounding = Math.min(ROUNDING_SAMPLES[1], Math.max(ROUNDING_SAMPLES[0], Math.round(radius * ROUNDING)));
  const flooded = floodBasin(blurField(depth, width, height, rounding), allowed, (Math.PI * radius ** 2 * AREA_SHARE) / CELL_SIZE ** 2);
  const { labels } = labelBodies(flooded, width, height);
  const [middleColumn, middleRow] = grid.toSample(...centre);
  const middle = Math.round(middleRow - row) * width + Math.round(middleColumn - column);
  const kept = labels[middle] || (deepest >= 0 ? labels[deepest] : 0);
  const wet = fillIslands(
    Uint8Array.from(labels, (label) => (kept && label === kept ? 1 : 0)),
    width,
    height,
  );

  return { column, row, width, height, wet };
};
