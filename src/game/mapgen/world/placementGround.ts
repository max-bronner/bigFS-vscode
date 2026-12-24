import { CELL_SIZE } from '../../../formats/map/mapGround';
import type { WorldPoint } from '../layoutAnchors';
import { HEIGHT_STEP, type ShapedTerrain } from '../terrain/shapedTerrain';
import { blurField, createPlanGrid, measureChamfer, type PlanGrid } from '../plan/planGrid';
import { GROUND_PARTS, readCell, type GroundPlan } from './planGroundTypes';
import { forEachInBridge } from '../plan/planBridges';
import { forEachInDisc, forEachInRamp } from '../plan/planTerraces';
import { listRoutePoints } from '../plan/planLayoutGraph';

export const KEPT_PAD = 1;
export const KEPT_FARM = 2;
export const KEPT_SITE = 4;
export const KEPT_RAMP = 8;
export const KEPT_FORD = 16;
export const KEPT_ROUTE = 32;
export const KEPT_EDGE = 64;
export const KEPT_BRIDGE = 128;

export const KEPT_ALL = KEPT_PAD | KEPT_FARM | KEPT_SITE | KEPT_RAMP | KEPT_FORD | KEPT_ROUTE | KEPT_EDGE | KEPT_BRIDGE;

export interface PlacementGround {
  grid: PlanGrid;
  width: number;
  height: number;
  slopes: Float32Array;
  relief: Float32Array;
  parts: Uint8Array;
  biomes: Uint8Array;
  walkable: Uint8Array;
  wet: Uint8Array;
  kept: Uint8Array;
  toWalkable: Float32Array;
  toWater: Float32Array;
  toCliff: Float32Array;
  toRoute: Float32Array;
  starts: readonly WorldPoint[];
  getCell(point: WorldPoint): number;
  getCentre(cell: number): WorldPoint;
}

const PAD_CLEARANCE = 60;

const RELIEF_BLUR = 13;

const SITE_CLEARANCE = 40;

const RAMP_CLEARANCE = 30;

const FORD_CLEARANCE = 90;

const BRIDGE_CLEARANCE = 60;
const BRIDGE_APPROACH = 180;

const ROUTE_CLEARANCE = 40;

const EDGE_CLEARANCE = 20;

const FARM_CLEAR_SHARE = 0.95;

const PART_INDEX = Object.fromEntries(GROUND_PARTS.map((part, at) => [part, at])) as Record<(typeof GROUND_PARTS)[number], number>;

export const isWetPart = (part: number): boolean => part === PART_INDEX.bed || part === PART_INDEX.ford;

export const PARTS = PART_INDEX;

const markNearSegment = (mask: Uint8Array, grid: PlanGrid, a: WorldPoint, b: WorldPoint, reach: number, flag: number) => {
  const [ax, ay] = grid.toSample(...a);
  const [bx, by] = grid.toSample(...b);
  const span = Math.ceil(reach / CELL_SIZE) + 1;
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy || 1;
  const limit = (reach / CELL_SIZE) ** 2;

  for (let y = Math.max(0, Math.floor(Math.min(ay, by)) - span); y <= Math.min(grid.height - 1, Math.ceil(Math.max(ay, by)) + span); y++) {
    for (let x = Math.max(0, Math.floor(Math.min(ax, bx)) - span); x <= Math.min(grid.width - 1, Math.ceil(Math.max(ax, bx)) + span); x++) {
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / lengthSquared));

      if ((x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2 <= limit) {
        mask[y * grid.width + x] |= flag;
      }
    }
  }
};

export const readPlacementGround = (terrain: ShapedTerrain, plan: GroundPlan): PlacementGround => {
  const { settings, samples, planes, graph, terraces } = terrain;
  const { width, height, border } = settings;
  const grid = createPlanGrid(width, height, border);
  const count = width * height;
  const slopes = new Float32Array(count);
  const walkable = new Uint8Array(count);
  const wet = new Uint8Array(count);
  const cliffs = new Uint8Array(count);
  const kept = new Uint8Array(count);
  const routes = new Uint8Array(count);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * width + x;
      const part = plan.parts[at];

      slopes[at] = readCell(samples, width, height, x, y).slope;
      wet[at] = isWetPart(part) ? 1 : 0;
      cliffs[at] = part === PART_INDEX.cliff ? 1 : 0;
      walkable[at] = planes[at] || (wet[at] && part !== PART_INDEX.ford) ? 0 : 1;
      if (grid.getEdgeDistance(...grid.toWorld(x, y)) < EDGE_CLEARANCE) {
        kept[at] |= KEPT_EDGE;
      }
    }
  }
  for (const place of graph.places) {
    if (place.kind === 'start') {
      forEachInDisc(grid, place.point, place.radius + PAD_CLEARANCE, (at) => (kept[at] |= KEPT_PAD));
    } else if (place.kind !== 'farm') {
      forEachInDisc(grid, place.point, place.radius + SITE_CLEARANCE, (at) => (kept[at] |= KEPT_SITE));
    }
  }
  for (const farm of graph.farms) {
    forEachInDisc(grid, farm.centre, farm.radius * FARM_CLEAR_SHARE, (at) => (kept[at] |= KEPT_FARM));
  }
  for (const ramp of terraces.ramps) {
    forEachInRamp(grid, ramp, RAMP_CLEARANCE, (at) => (kept[at] |= KEPT_RAMP));
  }
  for (const ford of terraces.water.fords) {
    forEachInDisc(grid, ford.point, ford.halfLength + FORD_CLEARANCE, (at) => (kept[at] |= KEPT_FORD));
  }
  for (const bridge of terraces.water.bridges) {
    forEachInBridge(grid, bridge, bridge.model.rampEnd + BRIDGE_APPROACH, bridge.model.halfWidth + BRIDGE_CLEARANCE, (at) => (kept[at] |= KEPT_BRIDGE));
  }
  for (const route of graph.routes) {
    const points = listRoutePoints(graph, route);

    points.slice(1).forEach((point, at) => {
      markNearSegment(kept, grid, points[at], point, ROUTE_CLEARANCE, KEPT_ROUTE);
      markNearSegment(routes, grid, points[at], point, CELL_SIZE / 2, 1);
    });
  }

  const land = Float32Array.from(samples, (sample) => sample * HEIGHT_STEP);
  const around = blurField(land, width, height, RELIEF_BLUR);

  return {
    grid,
    width,
    height,
    slopes,
    relief: land.map((value, at) => value - around[at]),
    parts: plan.parts,
    biomes: plan.biomes,
    walkable,
    wet,
    kept,
    toWalkable: measureChamfer(walkable, width, height, 1),
    toWater: measureChamfer(wet, width, height, 1),
    toCliff: measureChamfer(cliffs, width, height, 1),
    toRoute: measureChamfer(routes, width, height, 1),
    starts: graph.anchors.starts,
    getCell: ([x, y]) => {
      const [column, row] = grid.toSample(x, y);
      const cx = Math.floor(column);
      const cy = Math.floor(row);

      return cx < 0 || cy < 0 || cx >= width || cy >= height ? -1 : cy * width + cx;
    },
    getCentre: (cell) => {
      const x = cell % width;
      const [wx, wy] = grid.toWorld(x, (cell - x) / width);

      return [wx + CELL_SIZE / 2, wy + CELL_SIZE / 2];
    },
  };
};

export interface PointIndex {
  isClear(point: WorldPoint, gap: number): boolean;
  add(point: WorldPoint): void;
  remove(point: WorldPoint): void;
  countNear(point: WorldPoint, reach: number): number;
}

export const createPointIndex = (size = 50): PointIndex => {
  const buckets = new Map<number, WorldPoint[]>();
  const keyOf = (bx: number, by: number) => (bx + 2048) * 4096 + (by + 2048);
  const visit = ([x, y]: WorldPoint, reach: number, test: (point: WorldPoint) => boolean): boolean => {
    const span = Math.ceil(reach / size);
    const bx = Math.floor(x / size);
    const by = Math.floor(y / size);

    for (let dy = -span; dy <= span; dy++) {
      for (let dx = -span; dx <= span; dx++) {
        for (const point of buckets.get(keyOf(bx + dx, by + dy)) ?? []) {
          if (test(point)) {
            return true;
          }
        }
      }
    }
    return false;
  };

  return {
    isClear: (point, gap) => !visit(point, gap, ([px, py]) => (px - point[0]) ** 2 + (py - point[1]) ** 2 < gap * gap),
    add: (point) => {
      const key = keyOf(Math.floor(point[0] / size), Math.floor(point[1] / size));
      const bucket = buckets.get(key);

      if (bucket) {
        bucket.push(point);
      } else {
        buckets.set(key, [point]);
      }
    },
    remove: (point) => {
      const bucket = buckets.get(keyOf(Math.floor(point[0] / size), Math.floor(point[1] / size)));
      const at = bucket?.findIndex(([px, py]) => px === point[0] && py === point[1]) ?? -1;

      if (at >= 0) {
        bucket!.splice(at, 1);
      }
    },
    countNear: (point, reach) => {
      let total = 0;

      visit(point, reach, ([px, py]) => {
        total += (px - point[0]) ** 2 + (py - point[1]) ** 2 <= reach * reach ? 1 : 0;
        return false;
      });
      return total;
    },
  };
};
