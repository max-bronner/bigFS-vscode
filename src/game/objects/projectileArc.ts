import type { ProjectileArc } from './unitProfile';

type Point = [number, number, number];

const LENGTH_SAMPLES = 16;

const lerp = (a: Point, b: Point, t: number): Point => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

const clamp01 = (value: number) => Math.min(Math.max(Number.isFinite(value) ? value : 0, 0), 1);

const getFlattenScale = (arc: ProjectileArc, start: Point, end: Point): number | undefined => {
  if (!(arc.curveFlattenMinDist > 0)) {
    return undefined;
  }

  const half = arc.curveFlattenMinDist / 2;
  const distance = Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]);

  return distance < half ? 0 : distance < arc.curveFlattenMinDist ? (distance - half) / half : 1;
};

export const getArcControlPoints = (arc: ProjectileArc, start: Point, end: Point): [Point, Point, Point, Point] => {
  const first = clamp01(arc.firstPercentIndent);
  const second = clamp01(arc.secondPercentIndent);
  const at = (indent: number, z: number): Point => {
    const along = lerp(start, end, indent);

    return [along[0], along[1], z];
  };

  if (arc.ignoresTerrainHeight) {
    const rise = end[2] - start[2];

    return [start, at(first, start[2] + rise * arc.firstPercentHeight), at(second, start[2] + rise * arc.secondPercentHeight), end];
  }

  const scale = getFlattenScale(arc, start, end);

  if (scale !== undefined) {
    const aboveChord = (indent: number, height: number) => at(indent, lerp(start, end, indent)[2] + height * scale);

    return [start, aboveChord(first, arc.firstHeight), aboveChord(second, arc.secondHeight), end];
  }

  const base = Math.max(start[2], end[2]);

  return [start, at(first, base + arc.firstHeight), at(second, base + arc.secondHeight), end];
};

export const getPointOnArc = ([a, b, c, d]: readonly Point[], t: number): Point => {
  const u = 1 - t;
  const weights = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];

  return [0, 1, 2].map((axis) => weights[0] * a[axis] + weights[1] * b[axis] + weights[2] * c[axis] + weights[3] * d[axis]) as Point;
};

export const getFlightSeconds = (points: readonly Point[], speed: number): number => {
  if (!(speed > 0)) {
    return 0;
  }

  let length = 0;
  let last = points[0];

  for (let sample = 1; sample <= LENGTH_SAMPLES; sample++) {
    const next = getPointOnArc(points, sample / LENGTH_SAMPLES);

    length += Math.hypot(next[0] - last[0], next[1] - last[1], next[2] - last[2]);
    last = next;
  }
  return length / speed;
};
