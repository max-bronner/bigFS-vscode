import type { PickBounds } from '../../game/terrain/objectPick';

export type WorldPoint = [number, number, number];

export type GroundHeight = (x: number, y: number) => number;

export const DRAPE_LIFT = 0.5;

const RING_SEGMENTS = 48;

export const MARKER_RADIUS = 12;

export const RING_SCALE = 1.4;

export const MIN_RING_PIXELS = 40;

const BRACKET_FRACTION = 0.25;

export const getFootprintRadius = (bounds: PickBounds | undefined, scale = 1): number =>
  bounds
    ? Math.max(MARKER_RADIUS / 2, (Math.max(bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1]) / 2) * scale)
    : MARKER_RADIUS;

export const buildGroundRing = (
  centre: readonly [number, number],
  radius: number,
  groundHeight: GroundHeight,
  segments = RING_SEGMENTS,
): WorldPoint[] =>
  Array.from({ length: segments + 1 }, (_, at) => {
    const angle = (at / segments) * Math.PI * 2;
    const x = centre[0] + Math.cos(angle) * radius;
    const y = centre[1] + Math.sin(angle) * radius;

    return [x, y, groundHeight(x, y) + DRAPE_LIFT];
  });

export const buildGroundArc = (
  centre: readonly [number, number],
  radius: number,
  from: number,
  sweep: number,
  groundHeight: GroundHeight,
): WorldPoint[] => {
  const steps = Math.max(2, Math.ceil((Math.abs(sweep) / (Math.PI * 2)) * RING_SEGMENTS));

  return Array.from({ length: steps + 1 }, (_, at) => {
    const angle = from + (sweep * at) / steps;
    const x = centre[0] + Math.cos(angle) * radius;
    const y = centre[1] + Math.sin(angle) * radius;

    return [x, y, groundHeight(x, y) + DRAPE_LIFT];
  });
};

export const buildBrackets = (transform: ArrayLike<number>, bounds: PickBounds): [WorldPoint, WorldPoint][] => {
  const toWorld = (x: number, y: number, z: number): WorldPoint => [
    transform[0] * x + transform[4] * y + transform[8] * z + transform[12],
    transform[1] * x + transform[5] * y + transform[9] * z + transform[13],
    transform[2] * x + transform[6] * y + transform[10] * z + transform[14],
  ];
  const strokes: [WorldPoint, WorldPoint][] = [];
  const size = [0, 1, 2].map((axis) => (bounds.max[axis] - bounds.min[axis]) * BRACKET_FRACTION);

  for (const cx of [0, 1]) {
    for (const cy of [0, 1]) {
      for (const cz of [0, 1]) {
        const corner = [cx ? bounds.max[0] : bounds.min[0], cy ? bounds.max[1] : bounds.min[1], cz ? bounds.max[2] : bounds.min[2]];
        const inward = [cx ? -1 : 1, cy ? -1 : 1, cz ? -1 : 1];

        for (let axis = 0; axis < 3; axis++) {
          const end = [...corner];

          end[axis] += inward[axis] * size[axis];
          strokes.push([toWorld(corner[0], corner[1], corner[2]), toWorld(end[0], end[1], end[2])]);
        }
      }
    }
  }
  return strokes;
};

export interface RingMember {
  x: number;
  y: number;
  radius: number;
}

export const getRotationRing = (
  members: readonly RingMember[],
): { centre: [number, number]; radius: number } | undefined => {
  if (!members.length) {
    return undefined;
  }

  const xs = members.map((member) => member.x);
  const ys = members.map((member) => member.y);
  const centre: [number, number] =
    members.length === 1
      ? [members[0].x, members[0].y]
      : [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  const reach = Math.max(...members.map((member) => Math.hypot(member.x - centre[0], member.y - centre[1]) + member.radius));

  return { centre, radius: reach * RING_SCALE };
};

const SIGHT_SAMPLES = 12;

const SIGHT_TOLERANCE = 1;

export const isBehindGround = (eye: readonly number[], point: readonly number[], groundHeight: GroundHeight): boolean => {
  for (let sample = 1; sample <= SIGHT_SAMPLES; sample += 1) {
    const t = sample / (SIGHT_SAMPLES + 1);
    const x = eye[0] + (point[0] - eye[0]) * t;
    const y = eye[1] + (point[1] - eye[1]) * t;
    const z = eye[2] + (point[2] - eye[2]) * t;

    if (groundHeight(x, y) > z + SIGHT_TOLERANCE) {
      return true;
    }
  }
  return false;
};

export const getAngleAbout = (centre: readonly [number, number], point: readonly [number, number]): number =>
  Math.atan2(point[1] - centre[1], point[0] - centre[0]);

export const wrapTurn = (turn: number): number => {
  const wrapped = ((((turn + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;

  return wrapped === -Math.PI ? Math.PI : wrapped;
};

export const formatTurn = (turn: number): string => {
  const degrees = Math.round((turn * 180) / Math.PI);

  return `${degrees > 0 ? '+' : ''}${degrees}°`;
};

export const getSegmentDistance = (
  [px, py]: readonly [number, number],
  [ax, ay]: readonly [number, number],
  [bx, by]: readonly [number, number],
): number => {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length)) : 0;

  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};

export const getPolylineDistance = (
  point: readonly [number, number],
  line: readonly (readonly [number, number] | undefined)[],
): number => {
  let best = Infinity;

  for (let at = 1; at < line.length; at++) {
    const a = line[at - 1];
    const b = line[at];

    if (a && b) {
      best = Math.min(best, getSegmentDistance(point, a, b));
    }
  }
  return best;
};
