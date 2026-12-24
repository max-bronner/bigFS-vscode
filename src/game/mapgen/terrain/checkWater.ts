import { CELL_SIZE } from '../../../formats/map/mapGround';
import type { PlannedObject } from '../../../formats/map/mapBuilder';
import type { WorldPoint } from '../layoutAnchors';
import type { PlanGrid } from '../plan/planGrid';
import { getSegmentDistance } from '../../../core/getSegmentDistance';
import type { TerraceWater } from '../plan/planWaterLayers';
import { getRiverSurface, type CarvedRibbon, type CarvedStandingWater } from './carveWater';
import { FALL_MODELS, readGameHeight, type ShapedFall } from './dressFalls';

export const MOST_FALL_GAP = 8;

const MOST_MODEL_DOWNSTREAM = 35;
const MOST_MODEL_UPSTREAM = 5;

const FACE_REACH = 16;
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
  water: Pick<TerraceWater, 'courses' | 'layers' | 'sunk'>;
  levels: readonly number[];
  standing: readonly CarvedStandingWater[];
  ribbons: readonly CarvedRibbon[];
  objects: readonly PlannedObject[];
  falls: readonly ShapedFall[];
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

export const checkWater = ({ grid, heights, water, levels, standing, ribbons, objects, falls }: WaterCheckInput): WaterCheck => {
  const { courses, layers } = water;
  const outer = grid.border * CELL_SIZE;
  const playable: [number, number] = [(grid.width - 2 * grid.border) * CELL_SIZE, (grid.height - 2 * grid.border) * CELL_SIZE];
  const bodies = [
    ...standing.map((body) => ({ kind: body.kind, surface: body.kind === 'river' || body.kind === 'stream' ? body.height + 1 : body.height, points: body.points })),
    ...ribbons.map((ribbon) => ({ kind: ribbon.kind, surface: ribbon.height, points: [...ribbon.lines.map(({ a }) => a), ...ribbon.lines.map(({ b }) => b).reverse()] })),
  ];
  const flowing = bodies.slice(standing.length);
  const isOnStill = (point: WorldPoint, surface: number, kind: string) => bodies.slice(0, standing.length).some((body) => body.kind === kind && Math.abs(body.surface - surface) <= 1.5 && isInside(body.points, point));
  const isOnRibbon = (point: WorldPoint, surface: number, kind: string) => flowing.some((body) => body.kind === kind && Math.abs(body.surface - surface) <= 1.5 && isInside(body.points, point));
  const surfaceOf = (course: number, station: number) => getRiverSurface(levels, water, layers[course][station]);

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
  });
  for (const { kind, upper, flow, tiers } of falls) {
    tiers.forEach(({ lip, upper: above, lower: below }) => {
      const along = (distance: number): WorldPoint => [lip[0] + flow[0] * distance, lip[1] + flow[1] * distance];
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
      const gapTo = (surface: number, direction: number, isWet = isOnRibbon) => {
        for (let distance = 0; distance <= WATER_REACH; distance += 2) {
          if (isWet(along(face + direction * distance), surface, kind)) {
            return distance;
          }
        }
        return Infinity;
      };
      const stillGap = gapTo(above, -1, isOnStill);
      const upperGap = Math.max(gapTo(above, -1), stillGap === Infinity ? 0 : stillGap);
      const lowerGap = Math.min(
        gapTo(below, 1),
        bodies.some((body) => (body.kind === 'lake' || body.kind === 'sea') && Math.abs(body.surface - below) <= 1.5 && isInside(body.points, along(face + MOST_FALL_GAP))) ? 0 : Infinity,
      );
      const nearest = objects
        .filter((object) => models.has(object.template))
        .map((object) => ({ offset: (object.x - lip[0]) * flow[0] + (object.y - lip[1]) * flow[1] - face, sideways: Math.abs((object.x - lip[0]) * -flow[1] + (object.y - lip[1]) * flow[0]) }))
        .filter(({ offset, sideways }) => Math.abs(offset) <= WATER_REACH && sideways <= upper.halfWidth + 40)
        .sort((first, second) => Math.abs(first.offset) - Math.abs(second.offset))[0];

      if (upperGap > MOST_FALL_GAP || lowerGap > MOST_FALL_GAP || !nearest || nearest.offset > MOST_MODEL_DOWNSTREAM || nearest.offset < -MOST_MODEL_UPSTREAM) {
        shortFalls.push({ point: lip, upperGap, lowerGap, modelOffset: nearest?.offset });
      }
    });
  }
  return { looseEnds, doubled, falls: falls.length, shortFalls };
};
