import type { Vec3 } from './terrainLighting';

export type DrapeHeight = (x: number, y: number) => number;

export const DRAPE_STEP = 10;

export const DRAPE_LIFT = 0.5;

export const ARROW_SPACING = 80;

export const MAX_DRAPED_POINTS = 20000;

export const subdividePolyline = (
  points: readonly (readonly [number, number])[],
  isClosed: boolean,
  step = DRAPE_STEP,
): [number, number][] => {
  if (!points.length) {
    return [];
  }

  const corners = isClosed && points.length > 2 ? [...points, points[0]] : points;
  let length = 0;

  for (let at = 1; at < corners.length; at++) {
    length += Math.hypot(corners[at][0] - corners[at - 1][0], corners[at][1] - corners[at - 1][1]);
  }

  const spacing = Math.max(step, length / MAX_DRAPED_POINTS);
  const out: [number, number][] = [[corners[0][0], corners[0][1]]];

  for (let at = 1; at < corners.length; at++) {
    const [ax, ay] = corners[at - 1];
    const [bx, by] = corners[at];
    const pieces = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / spacing));

    for (let piece = 1; piece <= pieces; piece++) {
      const t = piece / pieces;

      out.push([ax + (bx - ax) * t, ay + (by - ay) * t]);
    }
  }
  return out;
};

export const drapePolyline = (
  points: readonly (readonly [number, number])[],
  groundHeight: DrapeHeight,
  isClosed: boolean,
  { step = DRAPE_STEP, lift = DRAPE_LIFT }: { step?: number; lift?: number } = {},
): Vec3[] => subdividePolyline(points, isClosed, step).map(([x, y]) => [x, y, groundHeight(x, y) + lift]);

export interface ArrowPlace {
  tip: [number, number];
  direction: [number, number];
}

export const listArrowPlaces = (
  from: readonly [number, number],
  to: readonly [number, number],
  { spacing = ARROW_SPACING, inset = 0 }: { spacing?: number; inset?: number } = {},
): ArrowPlace[] => {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);

  if (!(length > 0)) {
    return [];
  }

  const direction: [number, number] = [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
  const end = Math.max(0, length - inset);
  const places: ArrowPlace[] = [];
  const along = (distance: number): [number, number] => [from[0] + direction[0] * distance, from[1] + direction[1] * distance];

  for (let distance = spacing; distance <= end - spacing / 2 && places.length < MAX_DRAPED_POINTS; distance += spacing) {
    places.push({ tip: along(distance), direction });
  }
  places.push({ tip: along(end), direction });
  return places;
};

export const buildArrowhead = (place: ArrowPlace, size: number, groundHeight: DrapeHeight, lift = DRAPE_LIFT): Vec3[] => {
  const [dx, dy] = place.direction;
  const [tx, ty] = place.tip;
  const bx = tx - dx * size;
  const by = ty - dy * size;
  const corners: [number, number][] = [
    [tx, ty],
    [bx - dy * size * 0.5, by + dx * size * 0.5],
    [bx + dy * size * 0.5, by - dx * size * 0.5],
  ];

  return corners.map(([x, y]) => [x, y, groundHeight(x, y) + lift]);
};

export const buildGroundDisc = (
  centre: readonly [number, number],
  radius: number,
  groundHeight: DrapeHeight,
  segments = 32,
  lift = DRAPE_LIFT,
): Vec3[] => {
  const middle: Vec3 = [centre[0], centre[1], groundHeight(centre[0], centre[1]) + lift];
  const rim = Array.from({ length: segments + 1 }, (_, at): Vec3 => {
    const angle = (at / segments) * Math.PI * 2;
    const x = centre[0] + Math.cos(angle) * radius;
    const y = centre[1] + Math.sin(angle) * radius;

    return [x, y, groundHeight(x, y) + lift];
  });

  return Array.from({ length: segments }, (_, at) => [middle, rim[at], rim[at + 1]]).flat();
};

export interface StripLine {
  points: readonly Vec3[];
  colour: readonly [number, number, number, number];
  width: number;
}

export const STRIP_VERTEX_FLOATS = 15;

export interface StripMesh {
  vertices: Float32Array;
  indices: Uint32Array;
}

export const buildStripMesh = (lines: readonly StripLine[]): StripMesh => {
  const shown = lines.filter((line) => line.points.length > 1);
  const pointCount = shown.reduce((sum, line) => sum + line.points.length, 0);
  const stepCount = shown.reduce((sum, line) => sum + line.points.length - 1, 0);
  const vertices = new Float32Array(pointCount * 2 * STRIP_VERTEX_FLOATS);
  const indices = new Uint32Array(stepCount * 6);
  let vertex = 0;
  let index = 0;

  for (const { points, colour, width } of shown) {
    const last = points.length - 1;
    const isClosed = last > 1 && points[0].every((value, axis) => value === points[last][axis]);
    const first = vertex;

    points.forEach((point, at) => {
      const previous = at > 0 ? points[at - 1] : isClosed ? points[last - 1] : point;
      const next = at < last ? points[at + 1] : isClosed ? points[1] : point;

      for (const side of [1, -1]) {
        vertices.set([...previous, ...point, ...next, side, width, ...colour], vertex * STRIP_VERTEX_FLOATS);
        vertex++;
      }
    });
    for (let at = 0; at < last; at++) {
      const a = first + at * 2;

      indices.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], index);
      index += 6;
    }
  }
  return { vertices, indices };
};
