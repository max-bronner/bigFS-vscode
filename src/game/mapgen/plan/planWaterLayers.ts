import type { BridgePlan } from './planBridges';
import type { WorldPoint } from '../layoutAnchors';
import { getSegmentDistance } from '../../../core/getSegmentDistance';
import { BANK_WIDTH } from './planLayoutGraph';
import type { PlanGrid } from './planGrid';
import type { WaterCourse } from './planWaterCourses';

export interface TerraceLake {
  centre: WorldPoint;
  radius: number;
  layer: number;
  depth?: number;
  isle?: number;
  opensTo?: number;
  isTarn?: boolean;
  isMarsh?: boolean;
}

export interface Ford {
  course: number;
  station: number;
  point: WorldPoint;
  halfLength: number;
}

export interface TerraceWater {
  courses: WaterCourse[];
  layers: number[][];
  lakes: TerraceLake[];
  fords: Ford[];
  bridges: BridgePlan[];
  sunk?: readonly number[];
}

export const forEachInWater = (grid: PlanGrid, water: TerraceWater, reach: number, visit: (at: number, distance: number, layer: number) => void): void => {
  const count = grid.width * grid.height;
  const distances = new Float32Array(count).fill(Infinity);
  const nearestLayers = new Int8Array(count);
  const stamp = (low: WorldPoint, high: WorldPoint, measure: (point: WorldPoint) => [number, number]) => {
    const [c0, r0] = grid.toSample(...low);
    const [c1, r1] = grid.toSample(...high);

    for (let row = Math.max(0, Math.floor(r0)); row <= Math.min(grid.height - 1, Math.ceil(r1)); row++) {
      for (let column = Math.max(0, Math.floor(c0)); column <= Math.min(grid.width - 1, Math.ceil(c1)); column++) {
        const at = row * grid.width + column;
        const [distance, layer] = measure(grid.toWorld(column, row));

        if (distance <= reach && distance < distances[at]) {
          distances[at] = distance;
          nearestLayers[at] = layer;
        }
      }
    }
  };

  water.courses.forEach((course, index) => {
    for (let at = 1; at < course.stations.length; at++) {
      const a = course.stations[at - 1];
      const b = course.stations[at];
      const outer = Math.max(a.halfWidth, b.halfWidth) + BANK_WIDTH + reach;

      stamp(
        [Math.min(a.point[0], b.point[0]) - outer, Math.min(a.point[1], b.point[1]) - outer],
        [Math.max(a.point[0], b.point[0]) + outer, Math.max(a.point[1], b.point[1]) + outer],
        (point) => {
          const nearer = Math.hypot(point[0] - a.point[0], point[1] - a.point[1]) <= Math.hypot(point[0] - b.point[0], point[1] - b.point[1]) ? a : b;

          return [getSegmentDistance(point, a.point, b.point) - nearer.halfWidth - BANK_WIDTH, water.layers[index][nearer === a ? at - 1 : at]];
        },
      );
    }
  });
  for (const lake of water.lakes) {
    const outer = lake.radius + BANK_WIDTH + reach;

    stamp([lake.centre[0] - outer, lake.centre[1] - outer], [lake.centre[0] + outer, lake.centre[1] + outer], (point) => [
      Math.hypot(point[0] - lake.centre[0], point[1] - lake.centre[1]) - lake.radius - BANK_WIDTH,
      lake.layer,
    ]);
  }
  distances.forEach((distance, at) => {
    if (Number.isFinite(distance)) {
      visit(at, distance, nearestLayers[at]);
    }
  });
};
