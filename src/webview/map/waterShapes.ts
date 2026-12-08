import type { MapRiverLine } from '../../formats/map/mapWater';
import { moveArea, type AreaPoint } from './areaEdits';
import { state } from './state';
import { blendLines, listWaterMidpoints, moveLineCentre, type WaterHandle, type WaterThing } from './waterEdits';

export type WaterShape = ({ points: AreaPoint[]; lines?: undefined } | { points?: undefined; lines: MapRiverLine[] }) & { height?: number };

export const copyShape = (shape: WaterShape): WaterShape => {
  const copy: WaterShape = shape.lines
    ? { lines: shape.lines.map(({ a, b }) => ({ a: [a[0], a[1]], b: [b[0], b[1]] })) }
    : { points: shape.points!.map(([x, y]): AreaPoint => [x, y]) };

  return shape.height === undefined ? copy : { ...copy, height: shape.height };
};

export const readShape = ({ target, index }: WaterThing): WaterShape | undefined => {
  const terrain = state.terrain;

  if (target === 'river') {
    const river = terrain?.rivers[index];

    return river && copyShape({ lines: river.lines, height: river.height });
  }
  if (target === 'lake') {
    const lake = terrain?.water[index];

    return lake && copyShape({ points: lake.points, height: lake.height });
  }

  const wave = terrain?.waves[index];

  return wave && copyShape({ points: wave.points });
};

export const writeShape = ({ target, index }: WaterThing, shape: WaterShape): void => {
  const terrain = state.terrain;
  const height = shape.height === undefined ? {} : { height: shape.height };

  if (!terrain) {
    return;
  }
  if (target === 'river' && shape.lines && terrain.rivers[index]) {
    terrain.rivers[index] = { ...terrain.rivers[index], lines: shape.lines, ...height };
  } else if (target === 'lake' && shape.points && terrain.water[index]) {
    terrain.water[index] = { ...terrain.water[index], points: shape.points, ...height };
  } else if (target === 'wave' && shape.points && terrain.waves[index]) {
    terrain.waves[index] = { ...terrain.waves[index], points: shape.points };
  }
};

export const moveShape = (shape: WaterShape, step: readonly [number, number]): WaterShape => {
  const moved: WaterShape = shape.lines
    ? { lines: shape.lines.map((line) => ({ a: moveArea([line.a], step)[0], b: moveArea([line.b], step)[0] })) }
    : { points: moveArea(shape.points!, step) };

  return shape.height === undefined ? moved : { ...moved, height: shape.height };
};

export const dragShape = (origin: WaterShape, handle: WaterHandle, to: AreaPoint, grabbed: AreaPoint | undefined): WaterShape => {
  if (handle.kind === 'centre') {
    return moveShape(origin, grabbed ? [to[0] - grabbed[0], to[1] - grabbed[1]] : [0, 0]);
  }
  if (origin.lines) {
    if (handle.kind === 'bank') {
      return { ...origin, lines: origin.lines.map((line, at) => (at === handle.at ? { ...line, [handle.side]: to } : line)) };
    }
    return { ...origin, lines: origin.lines.map((line, at) => (at === handle.at ? moveLineCentre(line, to) : line)) };
  }
  return { ...origin, points: origin.points!.map((point, at) => (at === handle.at ? to : point)) };
};

export const insertAfter = (shape: WaterShape, edge: number): WaterShape => {
  if (shape.lines) {
    const next = shape.lines[edge + 1];

    return next ? { ...shape, lines: [...shape.lines.slice(0, edge + 1), blendLines(shape.lines[edge], next), ...shape.lines.slice(edge + 1)] } : shape;
  }

  const points = shape.points!;
  const midpoint = listWaterMidpoints(points, true)[edge];

  return midpoint ? { ...shape, points: [...points.slice(0, edge + 1), midpoint, ...points.slice(edge + 1)] } : shape;
};

export const removeAt = (shape: WaterShape, at: number): WaterShape =>
  shape.lines ? { ...shape, lines: shape.lines.filter((_, index) => index !== at) } : { ...shape, points: shape.points!.filter((_, index) => index !== at) };

export const countShapePoints = (shape: WaterShape): number => (shape.lines ? shape.lines.length : shape.points!.length);

export const isSameWater = (a: WaterThing | undefined, b: WaterThing | undefined): boolean => !!a && !!b && a.target === b.target && a.index === b.index;
