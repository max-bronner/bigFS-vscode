import type { SketchPoint } from './sketchGeometry';

export const SKETCH_AREAS = ['water', 'high', 'low', 'mountains', 'forest', 'biome'] as const;

export type SketchArea = (typeof SKETCH_AREAS)[number];

export const SKETCH_LINES = ['path', 'river', 'cliff'] as const;

export type SketchLine = (typeof SKETCH_LINES)[number];

export const SKETCH_MARKERS = ['start', 'choke', 'ramp', 'outpost', 'signalFire', 'inn', 'harbour', 'tower', 'lair', 'farm'] as const;

export type SketchMarker = (typeof SKETCH_MARKERS)[number];

export const SKETCH_SYMMETRIES = ['none', 'mirrorX', 'mirrorY', 'rotate2', 'rotate3', 'rotate4'] as const;

export type SketchSymmetry = (typeof SKETCH_SYMMETRIES)[number];

export type SketchShape =
  | {
      kind: 'area';
      area: SketchArea;
      points: SketchPoint[];
      isSmooth: boolean;
      biome?: string;
    }
  | {
      kind: 'line';
      line: SketchLine;
      points: SketchPoint[];
      width: number;
    }
  | { kind: 'marker'; marker: SketchMarker; point: SketchPoint };

export interface LayoutSketch {
  version: 2;
  symmetry: SketchSymmetry;
  shapes: SketchShape[];
}

export const MAX_SKETCH_STARTS = 8;

export const MAX_SKETCH_BIOMES = 8;

export const MAX_SKETCH_SHAPES = 400;

export const MAX_SHAPE_POINTS = 400;
const MAX_SKETCH_POINTS = 16_000;

export const MIN_LINE_WIDTH = 0.004;
export const MAX_LINE_WIDTH = 0.15;

export const DEFAULT_LINE_WIDTHS: Readonly<Record<SketchLine, number>> = { path: 0.035, river: 0.025, cliff: 0.01 };

export const createLayoutSketch = (symmetry: SketchSymmetry = 'none'): LayoutSketch => ({ version: 2, symmetry, shapes: [] });

export const listSketchStarts = (sketch: LayoutSketch): SketchPoint[] =>
  sketch.shapes.flatMap((shape) => (shape.kind === 'marker' && shape.marker === 'start' ? [shape.point] : []));

export const listSketchBiomes = (sketch: LayoutSketch): string[] => [
  ...new Set(sketch.shapes.flatMap((shape) => (shape.kind === 'area' && shape.area === 'biome' && shape.biome ? [shape.biome] : []))),
];

export const listShapePoints = (shape: SketchShape): SketchPoint[] => (shape.kind === 'marker' ? [shape.point] : shape.points);

export type SketchTransform = (point: SketchPoint) => SketchPoint;

export const getSymmetryTransforms = (symmetry: SketchSymmetry): SketchTransform[] => {
  const identity: SketchTransform = ([u, v]) => [u, v];

  switch (symmetry) {
    case 'mirrorX':
      return [identity, ([u, v]) => [1 - u, v]];
    case 'mirrorY':
      return [identity, ([u, v]) => [u, 1 - v]];
    case 'rotate2':
    case 'rotate3':
    case 'rotate4': {
      const turns = Number(symmetry.slice(-1));

      return Array.from({ length: turns }, (_, turn): SketchTransform => {
        const [cos, sin] = [Math.cos((2 * Math.PI * turn) / turns), Math.sin((2 * Math.PI * turn) / turns)];

        return turn ? ([u, v]) => [0.5 + (u - 0.5) * cos - (v - 0.5) * sin, 0.5 + (u - 0.5) * sin + (v - 0.5) * cos] : identity;
      });
    }
    default:
      return [identity];
  }
};

const clampPoint = ([u, v]: SketchPoint): SketchPoint => [Math.min(1, Math.max(0, u)), Math.min(1, Math.max(0, v))];

export const transformShape = (shape: SketchShape, transform: SketchTransform): SketchShape =>
  shape.kind === 'marker' ? { ...shape, point: clampPoint(transform(shape.point)) } : { ...shape, points: shape.points.map((point) => clampPoint(transform(point))) };

const SAME_POINT = 0.01;

export const isSameShape = (a: SketchShape, b: SketchShape): boolean => {
  if (a.kind !== b.kind || (a.kind === 'marker' && b.kind === 'marker' && a.marker !== b.marker)) {
    return false;
  }
  if ((a.kind === 'area' && b.kind === 'area' && (a.area !== b.area || a.biome !== b.biome)) || (a.kind === 'line' && b.kind === 'line' && a.line !== b.line)) {
    return false;
  }
  const [pa, pb] = [listShapePoints(a), listShapePoints(b)];

  return pa.length === pb.length && pa.every((point, at) => Math.hypot(point[0] - pb[at][0], point[1] - pb[at][1]) < SAME_POINT);
};

const SAME_PLACE = 0.03;

const isOverShape = (a: SketchShape, b: SketchShape): boolean => {
  const box = (shape: SketchShape) => {
    const points = listShapePoints(shape);
    const [us, vs] = [points.map(([u]) => u), points.map(([, v]) => v)];

    return [Math.min(...us), Math.min(...vs), Math.max(...us), Math.max(...vs)];
  };
  const [boxA, boxB] = [box(a), box(b)];
  const isAlike = a.kind === b.kind && (a.kind !== 'area' || b.kind !== 'area' || a.area === b.area) && (a.kind !== 'line' || b.kind !== 'line' || a.line === b.line);

  return isAlike && a.kind !== 'marker' && boxA.every((value, at) => Math.abs(value - boxB[at]) < SAME_PLACE);
};

export const listSymmetryCopies = (shape: SketchShape, symmetry: SketchSymmetry): SketchShape[] => {
  const copies: SketchShape[] = [];

  for (const transform of getSymmetryTransforms(symmetry).slice(1)) {
    const copy = transformShape(shape, transform);

    if (![shape, ...copies].some((each) => isSameShape(each, copy) || isOverShape(each, copy))) {
      copies.push(copy);
    }
  }
  return copies;
};

const readShare = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) && value >= -0.5 && value <= 1.5 ? Math.min(1, Math.max(0, value)) : undefined);

const readPoint = (value: unknown): SketchPoint | undefined => {
  if (!Array.isArray(value) || value.length !== 2) {
    return undefined;
  }
  const [u, v] = [readShare(value[0]), readShare(value[1])];

  return u === undefined || v === undefined ? undefined : [u, v];
};

const readPoints = (value: unknown, least: number, limit: number): SketchPoint[] | undefined => {
  if (!Array.isArray(value) || value.length < least || value.length > limit) {
    return undefined;
  }
  const points = value.map(readPoint);

  return points.every((point) => point !== undefined) ? (points as SketchPoint[]) : undefined;
};

const readShape = (value: unknown, budget: number, isBiome: (id: string) => boolean): SketchShape | undefined => {
  if (!value || typeof value !== 'object') {
    return undefined;
  }
  const given = value as Record<string, unknown>;
  const limit = Math.min(MAX_SHAPE_POINTS, budget);

  if (given.kind === 'area' && SKETCH_AREAS.includes(given.area as SketchArea)) {
    const points = readPoints(given.points, 3, limit);
    const biome = typeof given.biome === 'string' && isBiome(given.biome) ? given.biome : undefined;

    if (!points || (given.area === 'biome' && !biome)) {
      return undefined;
    }
    return { kind: 'area', area: given.area as SketchArea, points, isSmooth: given.isSmooth !== false, ...(given.area === 'biome' ? { biome } : {}) };
  }
  if (given.kind === 'line' && SKETCH_LINES.includes(given.line as SketchLine)) {
    const points = readPoints(given.points, 2, limit);
    const width = typeof given.width === 'number' && Number.isFinite(given.width) ? Math.min(MAX_LINE_WIDTH, Math.max(MIN_LINE_WIDTH, given.width)) : DEFAULT_LINE_WIDTHS[given.line as SketchLine];

    return points && { kind: 'line', line: given.line as SketchLine, points, width };
  }
  if (given.kind === 'marker' && SKETCH_MARKERS.includes(given.marker as SketchMarker)) {
    const point = readPoint(given.point);

    return point && { kind: 'marker', marker: given.marker as SketchMarker, point };
  }
  return undefined;
};

export const decodeLayoutSketch = (value: unknown, isBiome: (id: string) => boolean = () => true): LayoutSketch | undefined => {
  if (!value || typeof value !== 'object') {
    return undefined;
  }
  const given = value as Partial<Record<keyof LayoutSketch, unknown>>;

  if (given.version !== 2) {
    return undefined;
  }
  const symmetry = SKETCH_SYMMETRIES.includes(given.symmetry as SketchSymmetry) ? (given.symmetry as SketchSymmetry) : 'none';
  const shapes: SketchShape[] = [];
  const biomes = new Set<string>();
  let points = 0;
  let starts = 0;

  for (const each of Array.isArray(given.shapes) ? given.shapes.slice(0, MAX_SKETCH_SHAPES) : []) {
    const shape = readShape(each, MAX_SKETCH_POINTS - points, isBiome);

    if (!shape) {
      continue;
    }
    if (shape.kind === 'marker' && shape.marker === 'start' && ++starts > MAX_SKETCH_STARTS) {
      continue;
    }
    if (shape.kind === 'area' && shape.biome && !biomes.has(shape.biome)) {
      if (biomes.size >= MAX_SKETCH_BIOMES) {
        continue;
      }
      biomes.add(shape.biome);
    }
    points += listShapePoints(shape).length;
    shapes.push(shape);
  }
  return { version: 2, symmetry, shapes };
};

const roundShare = (share: number) => Math.round(share * 10_000) / 10_000;

export const encodeLayoutSketch = (sketch: LayoutSketch): LayoutSketch => ({
  version: 2,
  symmetry: sketch.symmetry,
  shapes: sketch.shapes.map((shape) => {
    const round = ([u, v]: SketchPoint): SketchPoint => [roundShare(u), roundShare(v)];

    return shape.kind === 'marker' ? { ...shape, point: round(shape.point) } : { ...shape, points: shape.points.map(round), ...(shape.kind === 'line' ? { width: roundShare(shape.width) } : {}) };
  }),
});
