import type { HitMesh } from '../../formats/apt/aptHitMesh';
import type { Instance } from './instance';
import { apply, getLocalBounds } from './scene';
import type { HitArea, Leaf } from './scene';

const toLeafSpace = (
  { matrix: [a, b, c, d, tx, ty] }: Pick<Leaf, 'matrix'>,
  [x, y]: [number, number],
): [number, number] | undefined => {
  const det = a * d - b * c;

  return det
    ? [(d * (x - tx) - c * (y - ty)) / det, (a * (y - ty) - b * (x - tx)) / det]
    : undefined;
};

const isInBounds = (leaf: Leaf, point: [number, number]): boolean => {
  const local = toLeafSpace(leaf, point);

  if (!local) {
    return false;
  }

  const [left, top, right, bottom] = getLocalBounds(leaf);

  return (
    local[0] >= left &&
    local[0] <= right &&
    local[1] >= top &&
    local[1] <= bottom
  );
};

const isInTriangle = (
  [px, py]: [number, number],
  triangles: ArrayLike<number>,
  at: number,
): boolean => {
  const [ax, ay, bx, by, cx, cy] = Array.from({ length: 6 }, (_, index) => triangles[at + index]);
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);

  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
};

export const isDrawnAt = (leaf: Leaf, point: [number, number]): boolean => {
  if (leaf.character?.type !== 'shape') {
    return isInBounds(leaf, point);
  }

  const local = toLeafSpace(leaf, point);

  return (
    !!local &&
    (leaf.movie.shapes[leaf.id] ?? []).some(({ triangles }) => {
      for (let at = 0; at < triangles.length; at += 6) {
        if (isInTriangle(local, triangles, at)) {
          return true;
        }
      }
      return false;
    })
  );
};

export const isInHitMesh = ({ vertices, triangles }: HitMesh, matrix: Leaf['matrix'], [px, py]: [number, number]): boolean => {
  for (let at = 0; at < triangles.length; at += 3) {
    const corners = [0, 1, 2].map((corner) => {
      const index = triangles[at + corner] * 2;

      return apply(matrix, [vertices[index], vertices[index + 1]]);
    });
    let isInside = false;

    corners.forEach(([ux, uy], corner) => {
      const [vx, vy] = corners[(corner + 2) % 3];

      if (uy <= py !== vy <= py && ((vx - ux) * (py - uy)) / (vy - uy) + ux > px) {
        isInside = !isInside;
      }
    });
    if (isInside) {
      return true;
    }
  }
  return false;
};

const isInTextRecord = (leaf: Leaf, [px, py]: [number, number]): boolean => {
  const [a, b, c, d, tx, ty] = leaf.matrix;
  const [left, top, right, bottom] = getLocalBounds(leaf);

  return (
    a * left + b * top + tx < px &&
    px < a * right + b * bottom + tx &&
    c * left + d * top + ty < py &&
    py < c * right + d * bottom + ty
  );
};

const isAreaHit = ({ leaf, target }: HitArea, point: [number, number]): boolean => {
  if (target.character?.type !== 'button') {
    return isInBounds(leaf, point);
  }

  const mesh = target.movie.hitMeshes?.[target.id];

  return leaf.character?.type === 'shape' ? !!mesh && isInHitMesh(mesh, leaf.matrix, point) : leaf.character?.type === 'editText' && isInTextRecord(leaf, point);
};

export const findPointerTargetAt = (
  hits: readonly HitArea[],
  point: [number, number],
): Instance | undefined => {
  for (let index = hits.length - 1; index >= 0; index--) {
    const { leaf, target } = hits[index];

    if (
      isAreaHit(hits[index], point) &&
      (leaf.masks ?? []).every(
        (mask) => !mask.length || mask.some((each) => isInBounds(each, point)),
      )
    ) {
      return target;
    }
  }
  return undefined;
};
