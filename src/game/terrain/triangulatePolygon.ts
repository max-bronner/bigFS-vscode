export const MAX_POLYGON_POINTS = 4096;

const MAX_SPLIT_RINGS = 64;

type Point = readonly [number, number];

const cross = (a: Point, b: Point, c: Point) =>
  (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);

const isBlocking = (a: Point, b: Point, c: Point, p: Point) =>
  cross(a, b, p) >= 0 &&
  cross(b, c, p) >= 0 &&
  cross(c, a, p) >= 0 &&
  ![a, b, c].some(([x, y]) => x === p[0] && y === p[1]);

const getDoubleArea = (points: readonly Point[]): number => {
  let sum = 0;
  let previous = points[points.length - 1];

  for (const point of points) {
    sum += previous[0] * point[1] - point[0] * previous[1];
    previous = point;
  }
  return sum;
};

const clipRing = (
  points: readonly Point[],
  start: number[],
  isForced: boolean,
): [number, number, number][] | undefined => {
  const ring = [...start];
  const triangles: [number, number, number][] = [];
  const push = (triangle: [number, number, number]) => {
    const [a, b, c] = triangle.map((index) => points[index]);

    if (cross(a, b, c) > 0) {
      triangles.push(triangle);
    }
  };

  while (ring.length > 3) {
    const count = ring.length;
    const corner = (slot: number): [Point, Point, Point] => [
      points[ring[(slot + count - 1) % count]],
      points[ring[slot]],
      points[ring[(slot + 1) % count]],
    ];
    const flat = ring.findIndex((_, slot) => cross(...corner(slot)) === 0);
    const ear =
      flat >= 0
        ? -1
        : ring.findIndex((_, slot) => {
            const [a, b, c] = corner(slot);

            return (
              cross(a, b, c) > 0 &&
              !ring.some(
                (other, at) =>
                  at !== slot &&
                  at !== (slot + count - 1) % count &&
                  at !== (slot + 1) % count &&
                  isBlocking(a, b, c, points[other]),
              )
            );
          });
    let slot: number;

    if (flat >= 0) {
      slot = flat;
    } else if (ear >= 0) {
      slot = ear;
    } else if (isForced) {
      slot = 0;
    } else {
      return undefined;
    }
    if (flat < 0) {
      push([ring[(slot + count - 1) % count], ring[slot], ring[(slot + 1) % count]]);
    }
    ring.splice(slot, 1);
  }
  if (ring.length === 3) {
    push([ring[0], ring[1], ring[2]]);
  }
  return triangles;
};

const findPinch = (points: readonly Point[], ring: readonly number[]): [number, number] | undefined => {
  const count = ring.length;

  for (let i = 0; i < count; i++) {
    for (let j = i + 2; j < count; j++) {
      if (i === 0 && j + 1 >= count) {
        continue;
      }

      const [a, b] = [points[ring[i]], points[ring[j]]];

      if (a[0] === b[0] && a[1] === b[1]) {
        return [i, j];
      }
    }
  }
  return undefined;
};

export const triangulatePolygon = (points: readonly [number, number][]): [number, number, number][] => {
  if (
    points.length < 3 ||
    points.length > MAX_POLYGON_POINTS ||
    points.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))
  ) {
    return [];
  }

  const area = getDoubleArea(points);

  if (area === 0 || !Number.isFinite(area)) {
    return [];
  }

  const first = points.map((_, index) => index);

  if (area < 0) {
    first.reverse();
  }

  const triangles: [number, number, number][] = [];
  const pending = [first];

  for (let rings = 1; pending.length; rings++) {
    const ring = pending.pop()!;

    if (ring.length < 3) {
      continue;
    }

    const isExhausted = rings >= MAX_SPLIT_RINGS;
    const clipped = clipRing(points, ring, isExhausted);

    if (clipped) {
      triangles.push(...clipped);
      continue;
    }

    const pinch = findPinch(points, ring);

    if (pinch) {
      const [i, j] = pinch;

      pending.push(ring.slice(i, j + 1), [...ring.slice(j), ...ring.slice(0, i + 1)]);
    } else {
      triangles.push(...(clipRing(points, ring, true) ?? []));
    }
  }
  return triangles;
};
