import type { Vec3 } from './terrainLighting';

export interface PickRay {
  origin: Vec3;
  direction: Vec3;
}

export interface PickBounds {
  min: readonly [number, number, number];
  max: readonly [number, number, number];
}

export interface PickBox {
  id: number;
  transform: ArrayLike<number>;
  bounds: PickBounds;
}

export interface PickMarker {
  id: number;
  at: readonly [number, number] | undefined;
  top?: readonly [number, number] | undefined;
}

const getMarkerDistance = ([x, y]: readonly [number, number], { at, top }: PickMarker): number => {
  if (!at) {
    return Infinity;
  }
  if (!top) {
    return Math.hypot(at[0] - x, at[1] - y);
  }

  const dx = top[0] - at[0];
  const dy = top[1] - at[1];
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((x - at[0]) * dx + (y - at[1]) * dy) / length)) : 0;

  return Math.hypot(x - (at[0] + t * dx), y - (at[1] + t * dy));
};

const invertBasis = (m: ArrayLike<number>): number[] | undefined => {
  const n00 = m[0], n01 = m[4], n02 = m[8];
  const n10 = m[1], n11 = m[5], n12 = m[9];
  const n20 = m[2], n21 = m[6], n22 = m[10];
  const inverse = [
    n11 * n22 - n12 * n21, n02 * n21 - n01 * n22, n01 * n12 - n02 * n11,
    n12 * n20 - n10 * n22, n00 * n22 - n02 * n20, n02 * n10 - n00 * n12,
    n10 * n21 - n11 * n20, n01 * n20 - n00 * n21, n00 * n11 - n01 * n10,
  ];
  const determinant = n00 * inverse[0] + n01 * inverse[3] + n02 * inverse[6];

  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-12) {
    return undefined;
  }
  return inverse.map((value) => value / determinant);
};

const applyRows = (rows: number[], [x, y, z]: Vec3): Vec3 => [
  rows[0] * x + rows[1] * y + rows[2] * z,
  rows[3] * x + rows[4] * y + rows[5] * z,
  rows[6] * x + rows[7] * y + rows[8] * z,
];

export const intersectPickBox = (ray: PickRay, transform: ArrayLike<number>, bounds: PickBounds): number | undefined => {
  const rows = invertBasis(transform);

  if (!rows) {
    return undefined;
  }

  const origin = applyRows(rows, [
    ray.origin[0] - transform[12],
    ray.origin[1] - transform[13],
    ray.origin[2] - transform[14],
  ]);
  const direction = applyRows(rows, ray.direction);
  let near = 0;
  let far = Infinity;

  for (let axis = 0; axis < 3; axis++) {
    const low = bounds.min[axis];
    const high = bounds.max[axis];

    if (!(low <= high)) {
      return undefined;
    }
    if (Math.abs(direction[axis]) < 1e-12) {
      if (origin[axis] < low || origin[axis] > high) {
        return undefined;
      }
      continue;
    }

    const t1 = (low - origin[axis]) / direction[axis];
    const t2 = (high - origin[axis]) / direction[axis];

    near = Math.max(near, Math.min(t1, t2));
    far = Math.min(far, Math.max(t1, t2));
    if (near > far) {
      return undefined;
    }
  }
  return near;
};

export const pickBoxes = (ray: PickRay, boxes: Iterable<PickBox>): number[] => {
  const hits: { id: number; t: number }[] = [];

  for (const box of boxes) {
    const t = intersectPickBox(ray, box.transform, box.bounds);

    if (t !== undefined && t > 0) {
      hits.push({ id: box.id, t });
    }
  }
  return hits.sort((a, b) => a.t - b.t).map((hit) => hit.id);
};

export const pickMarkers = (
  point: readonly [number, number],
  markers: Iterable<PickMarker>,
  radius: number,
): number[] => {
  const hits: { id: number; distance: number }[] = [];

  for (const marker of markers) {
    const distance = getMarkerDistance(point, marker);

    if (distance <= radius) {
      hits.push({ id: marker.id, distance });
    }
  }
  return hits.sort((a, b) => a.distance - b.distance).map((hit) => hit.id);
};

export const stackPicks = (models: readonly number[], markers: readonly number[]): number[] => [
  ...new Set([...models, ...markers]),
];

export const cyclePick = (
  stack: readonly number[],
  last: { stack: readonly number[]; picked: number } | undefined,
): number | undefined => {
  if (!stack.length) {
    return undefined;
  }

  const isSame = !!last && last.stack.length === stack.length && last.stack.every((id, at) => id === stack[at]);
  const at = isSame ? stack.indexOf(last!.picked) : -1;

  return stack[(at + 1) % stack.length];
};
