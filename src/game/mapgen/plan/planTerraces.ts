import type { WorldPoint } from '../layoutAnchors';
import { type TerraceWater } from './planWaterLayers';
import { type PlanGrid } from './planGrid';

export interface Ramp {
  centre: WorldPoint;
  direction: [number, number];
  width: number;
  length: number;
  lower: number;
  rise: number;
}

export interface TerracePlan {
  layerHeights: number[];
  placeLayers: number[];
  layers: Uint8Array;
  ramps: Ramp[];
  keepout: Uint8Array;
  water: TerraceWater;
}

const RAMP_MARGIN = 40;

const getRampCorners = (ramp: Ramp): WorldPoint[] => {
  const [dx, dy] = ramp.direction;
  const along = ramp.length / 2 + RAMP_MARGIN;
  const across = ramp.width / 2 + RAMP_MARGIN;

  return [
    [1, 1],
    [1, -1],
    [-1, -1],
    [-1, 1],
  ].map(([a, b]): WorldPoint => [ramp.centre[0] + dx * along * a - dy * across * b, ramp.centre[1] + dy * along * a + dx * across * b]);
};

export const doRampsOverlap = (first: Ramp, second: Ramp): boolean => {
  const corners = [getRampCorners(first), getRampCorners(second)];
  const axes = [first.direction, [-first.direction[1], first.direction[0]], second.direction, [-second.direction[1], second.direction[0]]];

  return axes.every(([ax, ay]) => {
    const [a, b] = corners.map((points) => points.map(([x, y]) => x * ax + y * ay));

    return Math.max(...a) > Math.min(...b) && Math.max(...b) > Math.min(...a);
  });
};

const forEachNearSegment = (
  grid: PlanGrid,
  a: WorldPoint,
  b: WorldPoint,
  reach: number,
  visit: (at: number, along: number, across: number) => void,
): void => {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const ux = (b[0] - a[0]) / length;
  const uy = (b[1] - a[1]) / length;
  const [c0, r0] = grid.toSample(Math.min(a[0], b[0]) - reach, Math.min(a[1], b[1]) - reach);
  const [c1, r1] = grid.toSample(Math.max(a[0], b[0]) + reach, Math.max(a[1], b[1]) + reach);

  for (let row = Math.max(0, Math.floor(r0)); row <= Math.min(grid.height - 1, Math.ceil(r1)); row++) {
    for (let column = Math.max(0, Math.floor(c0)); column <= Math.min(grid.width - 1, Math.ceil(c1)); column++) {
      const [x, y] = grid.toWorld(column, row);
      const along = (x - a[0]) * ux + (y - a[1]) * uy;
      const across = -(x - a[0]) * uy + (y - a[1]) * ux;

      if (along >= -reach && along <= length + reach && Math.abs(across) <= reach) {
        visit(row * grid.width + column, along, across);
      }
    }
  }
};

export const forEachInDisc = (grid: PlanGrid, [x, y]: WorldPoint, radius: number, visit: (at: number, distance: number) => void): void => {
  const [cx, cy] = grid.toSample(x, y);
  const reach = radius / 10;

  for (let row = Math.max(0, Math.floor(cy - reach)); row <= Math.min(grid.height - 1, Math.ceil(cy + reach)); row++) {
    for (let column = Math.max(0, Math.floor(cx - reach)); column <= Math.min(grid.width - 1, Math.ceil(cx + reach)); column++) {
      const distance = Math.hypot(column - cx, row - cy) * 10;

      if (distance <= radius) {
        visit(row * grid.width + column, distance);
      }
    }
  }
};

export const forEachInRamp = (grid: PlanGrid, ramp: Ramp, margin: number, visit: (at: number, along: number, across: number) => void): void => {
  const [dx, dy] = ramp.direction;
  const half = ramp.length / 2 + margin;
  const a: WorldPoint = [ramp.centre[0] - dx * half, ramp.centre[1] - dy * half];
  const b: WorldPoint = [ramp.centre[0] + dx * half, ramp.centre[1] + dy * half];

  forEachNearSegment(grid, a, b, ramp.width / 2 + margin, (at, along, across) => {
    if (along >= 0 && along <= 2 * half) {
      visit(at, along - half, across);
    }
  });
};

export const holdRampLayers = (grid: PlanGrid, layers: Uint8Array, ramp: Ramp): void => {
  forEachInRamp(grid, ramp, RAMP_MARGIN, (at, along) => {
    layers[at] = along < 0 ? ramp.lower : ramp.lower + ramp.rise;
  });
};

