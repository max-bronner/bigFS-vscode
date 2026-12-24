import { getSegmentDistance } from '../../../core/getSegmentDistance';

export type SketchPoint = [number, number];

const SMOOTH_ROUNDS = 3;

export const smoothOutline = (points: readonly SketchPoint[]): SketchPoint[] => {
  let outline = [...points];

  if (outline.length < 3) {
    return outline;
  }
  for (let round = 0; round < SMOOTH_ROUNDS; round++) {
    const next: SketchPoint[] = [];

    outline.forEach((a, at) => {
      const b = outline[(at + 1) % outline.length];

      next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    });
    outline = next;
  }
  return outline;
};

export const smoothStroke = (points: readonly SketchPoint[]): SketchPoint[] => {
  let line = [...points];

  if (line.length < 3) {
    return line;
  }
  for (let round = 0; round < SMOOTH_ROUNDS; round++) {
    const next: SketchPoint[] = [line[0]];

    for (let at = 0; at < line.length - 1; at++) {
      const [a, b] = [line[at], line[at + 1]];

      next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    next.push(line[line.length - 1]);
    line = next;
  }
  return line;
};

export const simplifyStroke = (points: readonly SketchPoint[], tolerance: number): SketchPoint[] => {
  if (points.length < 3) {
    return [...points];
  }
  const kept = new Uint8Array(points.length);
  const spans: [number, number][] = [[0, points.length - 1]];

  kept[0] = 1;
  kept[points.length - 1] = 1;
  while (spans.length) {
    const [first, last] = spans.pop()!;
    let farthest = -1;
    let distance = tolerance;

    for (let at = first + 1; at < last; at++) {
      const each = getSegmentDistance(points[at], points[first], points[last]);

      if (each > distance) {
        distance = each;
        farthest = at;
      }
    }
    if (farthest >= 0) {
      kept[farthest] = 1;
      spans.push([first, farthest], [farthest, last]);
    }
  }
  return points.filter((_, at) => kept[at]);
};

export const isInsideOutline = ([x, y]: readonly [number, number], outline: readonly (readonly [number, number])[]): boolean => {
  let isInside = false;

  for (let at = 0, before = outline.length - 1; at < outline.length; before = at++) {
    const [ax, ay] = outline[at];
    const [bx, by] = outline[before];

    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) {
      isInside = !isInside;
    }
  }
  return isInside;
};

export const getLineDistance = (point: readonly [number, number], line: readonly (readonly [number, number])[], isClosed = false): number => {
  let least = line.length ? Math.hypot(point[0] - line[0][0], point[1] - line[0][1]) : Infinity;

  for (let at = 1; at < line.length + (isClosed ? 1 : 0); at++) {
    least = Math.min(least, getSegmentDistance(point, line[at - 1], line[at % line.length]));
  }
  return least;
};
