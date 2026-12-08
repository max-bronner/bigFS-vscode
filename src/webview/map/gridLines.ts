import type { MapExtent } from './areaEdits';

export const MIN_GRID_PIXELS = 12;

export const MAX_GRID_LINES = 160;

const STEP_FACTORS = [1, 2, 5];

export const getGridStep = (grid: number, pixelsPerUnit: number): number => {
  const base = grid > 0 ? grid : 10;

  if (!(pixelsPerUnit > 0) || !Number.isFinite(pixelsPerUnit)) {
    return base;
  }
  for (let decade = 1; decade < 1e9; decade *= 10) {
    for (const factor of STEP_FACTORS) {
      if (base * factor * decade * pixelsPerUnit >= MIN_GRID_PIXELS) {
        return base * factor * decade;
      }
    }
  }
  return base;
};

export type GridLine = [[number, number], [number, number]];

export const listGridLines = ([minX, minY, maxX, maxY]: MapExtent, step: number): GridLine[] => {
  if (!(step > 0) || !(maxX > minX) || !(maxY > minY)) {
    return [];
  }

  let spacing = step;

  while ((maxX - minX) / spacing > MAX_GRID_LINES || (maxY - minY) / spacing > MAX_GRID_LINES) {
    spacing *= 2;
  }

  const lines: GridLine[] = [];

  for (let x = Math.ceil(minX / spacing) * spacing; x <= maxX; x += spacing) {
    lines.push([
      [x, minY],
      [x, maxY],
    ]);
  }
  for (let y = Math.ceil(minY / spacing) * spacing; y <= maxY; y += spacing) {
    lines.push([
      [minX, y],
      [maxX, y],
    ]);
  }
  return lines;
};
