import type { PickRay } from '../../game/terrain/objectPick';
import type { MoveAxis } from './moveAxis';
import { snapDelta, snapToGrid } from './selectionEdits';
import { getSegmentDistance } from '../../core/getSegmentDistance';
import { type WorldPoint } from './selectionShapes';

export type GizmoAxis = Exclude<MoveAxis, 'free'>;

export const GIZMO_AXES: readonly GizmoAxis[] = ['x', 'y', 'height'];

export const ARROW_PIXELS = 90;
export const ARROW_GAP_PIXELS = 16;
export const ARROW_PICK_PIXELS = 8;
const MIN_ARROW_SHARE = 0.3;
const OVERLAP_COS = Math.cos((20 * Math.PI) / 180);
const SIDE_PIXELS = 24;
const SCALE_SAMPLE = 10;

const AXIS_DIRECTIONS: Record<GizmoAxis, WorldPoint> = { x: [1, 0, 0], y: [0, 1, 0], height: [0, 0, 1] };

export type GizmoProjection = (point: WorldPoint) => readonly [number, number] | undefined;

export interface GizmoArrow {
  axis: GizmoAxis;
  from: WorldPoint;
  to: WorldPoint;
}

export const getWorldPerPixel = (anchor: WorldPoint, project: GizmoProjection, eye?: readonly number[]): number | undefined => {
  const dx = eye ? anchor[0] - eye[0] : 0;
  const dy = eye ? anchor[1] - eye[1] : 0;
  const length = Math.hypot(dx, dy);
  const [ax, ay] = length > 1e-6 ? [dy / length, -dx / length] : [1, 0];
  const at = project(anchor);
  const across = project([anchor[0] + ax * SCALE_SAMPLE, anchor[1] + ay * SCALE_SAMPLE, anchor[2]]);
  const pixels = at && across ? Math.hypot(across[0] - at[0], across[1] - at[1]) : 0;

  return pixels > 1e-6 ? SCALE_SAMPLE / pixels : undefined;
};

export const buildGizmoArrows = (
  anchor: WorldPoint,
  worldPerPixel: number,
  project: GizmoProjection,
  axes: readonly GizmoAxis[] = GIZMO_AXES,
): GizmoArrow[] => {
  const at = project(anchor);
  const reach = ARROW_PIXELS * worldPerPixel;
  const gap = ARROW_GAP_PIXELS * worldPerPixel;
  const along = (from: WorldPoint, [ux, uy, uz]: WorldPoint, distance: number): WorldPoint => [
    from[0] + ux * distance,
    from[1] + uy * distance,
    from[2] + uz * distance,
  ];
  const getScreenWay = (axis: GizmoAxis): [number, number] | undefined => {
    const tip = project(along(anchor, AXIS_DIRECTIONS[axis], reach));
    const length = at && tip ? Math.hypot(tip[0] - at[0], tip[1] - at[1]) : 0;

    return at && tip && length >= ARROW_PIXELS * MIN_ARROW_SHARE ? [(tip[0] - at[0]) / length, (tip[1] - at[1]) / length] : undefined;
  };
  const ways = new Map<GizmoAxis, [number, number]>();

  for (const axis of axes) {
    const way = getScreenWay(axis);

    if (way) {
      ways.set(axis, way);
    }
  }

  const height = ways.get('height');
  const covered = height && (['y', 'x'] as const).find((axis) => {
    const way = ways.get(axis);

    return way && way[0] * height[0] + way[1] * height[1] > OVERLAP_COS;
  });
  const heightBase = covered ? along(anchor, AXIS_DIRECTIONS[covered === 'y' ? 'x' : 'y'], -SIDE_PIXELS * worldPerPixel) : anchor;

  return axes.flatMap((axis) => {
    const base = axis === 'height' ? heightBase : anchor;

    return ways.has(axis) ? [{ axis, from: along(base, AXIS_DIRECTIONS[axis], gap), to: along(base, AXIS_DIRECTIONS[axis], reach) }] : [];
  });
};

export const pickGizmoArrow = (
  point: readonly [number, number],
  arrows: readonly GizmoArrow[],
  project: GizmoProjection,
): GizmoAxis | undefined => {
  let best: GizmoAxis | undefined;
  let bestDistance = ARROW_PICK_PIXELS;

  for (const arrow of arrows) {
    const from = project(arrow.from);
    const to = project(arrow.to);
    const distance = from && to ? getSegmentDistance(point, from, to) : Infinity;

    if (distance <= bestDistance) {
      best = arrow.axis;
      bestDistance = distance;
    }
  }
  return best;
};

export const getAxisParameter = (ray: PickRay, origin: WorldPoint, axis: GizmoAxis): number | undefined => {
  const u = AXIS_DIRECTIONS[axis];
  const length = Math.hypot(...ray.direction);

  if (length < 1e-9) {
    return undefined;
  }

  const d = ray.direction.map((value) => value / length);
  const w = [origin[0] - ray.origin[0], origin[1] - ray.origin[1], origin[2] - ray.origin[2]];
  const b = u[0] * d[0] + u[1] * d[1] + u[2] * d[2];
  const denominator = 1 - b * b;

  if (denominator < 1e-6) {
    return undefined;
  }

  const along = u[0] * w[0] + u[1] * w[1] + u[2] * w[2];
  const across = d[0] * w[0] + d[1] * w[1] + d[2] * w[2];

  return (b * across - along) / denominator;
};

export interface ArrowMove {
  delta: [number, number];
  rise: number;
}

export const getArrowMove = (axis: GizmoAxis, travelled: number, anchor: readonly [number, number], grid?: number): ArrowMove => {
  if (axis === 'height') {
    return { delta: [0, 0], rise: grid ? snapToGrid(travelled, grid) : travelled };
  }

  const step: [number, number] = axis === 'x' ? [travelled, 0] : [0, travelled];
  const [dx, dy] = grid ? snapDelta(anchor, step, grid) : step;

  return { delta: axis === 'x' ? [dx, 0] : [0, dy], rise: 0 };
};

export const getArrowLabel = (axis: GizmoAxis): string => (axis === 'height' ? 'Z' : axis.toUpperCase());
