import type { RiverForm } from '../archetypes/archetypeTypes';
import type { WorldPoint } from '../layoutAnchors';

export interface CourseStation {
  point: WorldPoint;
  along: number;
  normal: [number, number];
  halfWidth: number;
}

export interface WaterCourse {
  kind: 'river' | 'stream';
  stations: CourseStation[];
  endsInLake: boolean;
  form?: RiverForm;
}

export interface LakePlan {
  centre: WorldPoint;
  radius: number;
  isMeeting: boolean;
}

export interface WaterCourses {
  courses: WaterCourse[];
  lakes: LakePlan[];
}

export const STATION_STEP = 40;

export const toStations = (points: readonly WorldPoint[], halfWidth: (at: number) => number): CourseStation[] => {
  let along = 0;

  return points.map((point, at) => {
    const before = points[Math.max(0, at - 1)];
    const after = points[Math.min(points.length - 1, at + 1)];
    const length = Math.hypot(after[0] - before[0], after[1] - before[1]) || 1;

    along += at ? Math.hypot(point[0] - points[at - 1][0], point[1] - points[at - 1][1]) : 0;
    return { point, along, normal: [-(after[1] - before[1]) / length, (after[0] - before[0]) / length], halfWidth: halfWidth(at) };
  });
};
