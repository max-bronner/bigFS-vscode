import { CELL_SIZE } from '../../../formats/map/mapGround';
import type { PlannedObject } from '../../../formats/map/mapBuilder';
import type { WorldPoint } from '../layoutAnchors';
import type { PlanGrid } from '../plan/planGrid';
import { getSegmentDistance } from '../plan/planLayoutGraph';
import type { TerraceWater } from '../plan/planWaterLayers';
import { WATER_BELOW_BANK, type CarvedRibbon, type CarvedStandingWater } from './carveWater';
import { FALL_MODELS, readGameHeight } from './dressFalls';

export const MOST_FALL_GAP = 8;

const MOST_MODEL_DOWNSTREAM = 35;
const MOST_MODEL_UPSTREAM = 5;

const FACE_REACH = 40;
const WATER_REACH = 120;

export interface ShortFall {
  point: WorldPoint;
  upperGap: number;
  lowerGap: number;
  modelOffset?: number;
}

export interface WaterCheck {
  looseEnds: WorldPoint[];
  doubled: number;
  falls: number;
  shortFalls: ShortFall[];
}

export interface WaterCheckInput {
  grid: PlanGrid;
  heights: Float32Array;
  water: Pick<TerraceWater, 'courses' | 'layers'>;
  levels: readonly number[];
  standing: readonly CarvedStandingWater[];
  ribbons: readonly CarvedRibbon[];
  objects: readonly PlannedObject[];
}

const isInside = (points: readonly WorldPoint[], [x, y]: WorldPoint): boolean => {
  let inside = false;

  for (let at = 0, before = points.length - 1; at < points.length; before = at++) {
    const [ax, ay] = points[at];
    const [bx, by] = points[before];

    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) {
      inside = !inside;
    }
  }
  return inside;
};

export const checkWater = ({ grid, heights, water, levels, standing, ribbons, objects }: WaterCheckInput): WaterCheck => {
  const { courses, layers } = water;
  const outer = grid.border * CELL_SIZE;
  const playable: [number, number] = [(grid.width - 2 * grid.border) * CELL_SIZE, (grid.height - 2 * grid.border) * CELL_SIZE];
  const bodies = [
    ...standing.map((body) => ({ kind: body.kind, surface: body.kind === 'river' || body.kind === 'stream' ? body.height + 1 : body.height, points: body.points })),
    ...ribbons.map((ribbon) => ({ kind: ribbon.kind, surface: ribbon.height, points: [...ribbon.lines.map(({ a }) => a), ...ribbon.lines.map(({ b }) => b).reverse()] })),
  ];
  const flowing = bodies.slice(standing.length);
  const isOnRibbon = (point: WorldPoint, surface: number, kind: string) => flowing.some((body) => body.kind === kind && Math.abs(body.surface - surface) <= 1.5 && isInside(body.points, point));
  const surfaceOf = (course: number, station: number) => levels[layers[course][station]] - WATER_BELOW_BANK;

  const isOnCourse = (index: number, point: WorldPoint, isLower?: (at: number) => boolean) =>
    courses[index].stations.some((each, at, stations) => {
      const next = stations[Math.min(stations.length - 1, at + 1)];

      return getSegmentDistance(point, each.point, next.point) <= Math.max(each.halfWidth, next.halfWidth) + CELL_SIZE && (!isLower || isLower(at));
    });
  const hasOutlet = (index: number, station: number): boolean => {
    const { point, halfWidth } = courses[index].stations[station];
    const surface = surfaceOf(index, station);
    const fromEdge = Math.min(point[0] + outer, point[1] + outer, playable[0] + outer - point[0], playable[1] + outer - point[1]);

    if (fromEdge <= halfWidth) {
      return true;
    }
    const isTouching = (points: readonly WorldPoint[]) =>
      isInside(points, point) || points.some((each, at) => getSegmentDistance(point, each, points[(at + 1) % points.length]) <= halfWidth + CELL_SIZE);

    if (bodies.some((body) => (body.kind === 'lake' || body.kind === 'sea') && body.surface <= surface + 1.5 && isTouching(body.points))) {
      return true;
    }
    return courses.some((_, other) => other !== index && isOnCourse(other, point, (at) => surfaceOf(other, at) <= surface + 1.5));
  };
  const doubled = courses.filter((course, index) => courses.some((_, other) => other < index && course.stations.filter(({ point }) => isOnCourse(other, point)).length * 2 > course.stations.length)).length;
  const looseEnds: WorldPoint[] = [];
  const shortFalls: ShortFall[] = [];
  let falls = 0;
  const models = new Set(FALL_MODELS.map((model) => model.template));

  courses.forEach((course, index) => {
    const { stations } = course;

    if (stations.length < 2) {
      return;
    }
    if (!hasOutlet(index, stations.length - 1)) {
      looseEnds.push(stations[stations.length - 1].point);
    }
    if (course.kind === 'river' && !hasOutlet(index, 0)) {
      looseEnds.push(stations[0].point);
    }
    for (let at = 1; at < stations.length; at++) {
      if (layers[index][at] === layers[index][at - 1]) {
        continue;
      }
      const [upper, lower] = layers[index][at - 1] > layers[index][at] ? [at - 1, at] : [at, at - 1];
      const a = stations[upper].point;
      const b = stations[lower].point;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const flow: [number, number] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
      const step: WorldPoint = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const along = (distance: number): WorldPoint => [step[0] + flow[0] * distance, step[1] + flow[1] * distance];
      const ground = (distance: number) => readGameHeight(grid, heights, along(distance));
      let face = 0;
      let steepest = -Infinity;

      for (let distance = -FACE_REACH; distance <= FACE_REACH; distance += 2) {
        const drop = ground(distance - 5) - ground(distance + 5);

        if (drop > steepest) {
          steepest = drop;
          face = distance;
        }
      }
      const gapTo = (surface: number, direction: number) => {
        for (let distance = 0; distance <= WATER_REACH; distance += 2) {
          if (isOnRibbon(along(face + direction * distance), surface, course.kind)) {
            return distance;
          }
        }
        return Infinity;
      };
      const upperGap = gapTo(surfaceOf(index, upper), -1);
      const lowerSurface = surfaceOf(index, lower);
      const lowerGap = Math.min(
        gapTo(lowerSurface, 1),
        bodies.some((body) => (body.kind === 'lake' || body.kind === 'sea') && Math.abs(body.surface - lowerSurface) <= 1.5 && isInside(body.points, along(face + MOST_FALL_GAP))) ? 0 : Infinity,
      );
      const nearest = objects
        .filter((object) => models.has(object.template))
        .map((object) => ({ offset: (object.x - step[0]) * flow[0] + (object.y - step[1]) * flow[1] - face, sideways: Math.abs((object.x - step[0]) * -flow[1] + (object.y - step[1]) * flow[0]) }))
        .filter(({ offset, sideways }) => Math.abs(offset) <= WATER_REACH && sideways <= stations[upper].halfWidth + 40)
        .sort((first, second) => Math.abs(first.offset) - Math.abs(second.offset))[0];

      falls++;
      if (upperGap > MOST_FALL_GAP || lowerGap > MOST_FALL_GAP || !nearest || nearest.offset > MOST_MODEL_DOWNSTREAM || nearest.offset < -MOST_MODEL_UPSTREAM) {
        shortFalls.push({ point: step, upperGap, lowerGap, modelOffset: nearest?.offset });
      }
    }
  });
  return { looseEnds, doubled, falls, shortFalls };
};
