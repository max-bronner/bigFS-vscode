import { CLIFF_RANGE } from './mapTerrain';

export const CELL_SIZE = 10;

const IMPASSABLE_BIT = 1;
const EXTRA_PASSABLE_BIT = 1 << 4;

export const WADE_DEPTH = 5;

const CLEAR = 0;
export const CLIFF = 1;
export const WET = 2;
export const DEEP = 4;
export const BORDER = 8;

export interface GroundHeights {
  width: number;
  height: number;
  border: number;
  boundaries: readonly [number, number][];
  samples: ArrayLike<number>;
  verticalScale: number;
  planes?: ArrayLike<number>;
}

export interface GroundWater {
  height: number;
  points: readonly [number, number][];
}

export interface MapGround {
  columns: number;
  rows: number;
  border: number;
  flags: Uint8Array;
  playable: readonly [number, number][];
  getHeight(x: number, y: number): number;
  getCell(x: number, y: number): number;
  getEdgeDistance(x: number, y: number): number;
}

export const isInsidePolygon = (xs: readonly number[], ys: readonly number[], x: number, y: number): boolean => {
  let inside = false;

  for (let at = 0, back = xs.length - 1; at < xs.length; back = at++) {
    if (ys[at] > y !== ys[back] > y && x < ((xs[back] - xs[at]) * (y - ys[at])) / (ys[back] - ys[at]) + xs[at]) {
      inside = !inside;
    }
  }
  return inside;
};

export const readGround = (heights: GroundHeights, water: readonly GroundWater[] = []): MapGround => {
  const width = Math.max(0, Math.floor(heights.width));
  const height = Math.max(0, Math.floor(heights.height));
  const columns = Math.max(0, width - 1);
  const rows = Math.max(0, height - 1);
  const { border, samples } = heights;
  const scale = Number.isFinite(heights.verticalScale) ? Math.abs(heights.verticalScale) : 0;
  const sampleAt = (column: number, row: number): number =>
    column < 0 || row < 0 || column >= width || row >= height ? 0 : (samples[row * width + column] ?? 0);
  const flags = new Uint8Array(columns * rows);
  const toWorld = (cell: number) => (cell - border) * CELL_SIZE;
  const playable = heights.boundaries
    .filter(([x, y]) => x > 0 && y > 0)
    .map(([x, y]): [number, number] => [x * CELL_SIZE, y * CELL_SIZE]);

  const getHeight = (x: number, y: number): number =>
    sampleAt(Math.round(x / CELL_SIZE) + border, Math.round(y / CELL_SIZE) + border) * scale;

  const getCell = (x: number, y: number): number => {
    const column = Math.floor(x / CELL_SIZE) + border;
    const row = Math.floor(y / CELL_SIZE) + border;

    return column < 0 || row < 0 || column >= columns || row >= rows ? -1 : row * columns + column;
  };

  const getEdgeDistance = (x: number, y: number): number => {
    const rectangles: [number, number, number, number][] = playable.length
      ? playable.map(([highX, highY]) => [0, 0, highX, highY])
      : [[toWorld(0), toWorld(0), toWorld(columns), toWorld(rows)]];

    return Math.max(
      ...rectangles.map(([lowX, lowY, highX, highY]) => Math.min(x - lowX, y - lowY, highX - x, highY - y)),
    );
  };

  const cliffs: number[] = [];
  const { planes } = heights;
  const isExtraPassable = (column: number, row: number) => !!planes && ((planes[row * width + column] ?? 0) & EXTRA_PASSABLE_BIT) !== 0;

  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      if (planes) {
        if (((planes[row * width + column] ?? 0) & IMPASSABLE_BIT) !== 0 && !isExtraPassable(column, row)) {
          cliffs.push(row * columns + column);
        }
        continue;
      }

      const corners = [
        sampleAt(column, row),
        sampleAt(column + 1, row),
        sampleAt(column + 1, row + 1),
        sampleAt(column, row + 1),
      ];

      if ((Math.max(...corners) - Math.min(...corners)) * scale > CLIFF_RANGE) {
        cliffs.push(row * columns + column);
      }
    }
  }
  for (const cell of cliffs) {
    const column = cell % columns;
    const row = (cell - column) / columns;

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const x = column + dx;
        const y = row + dy;

        if (x >= 0 && y >= 0 && x < columns && y < rows && !isExtraPassable(x, y)) {
          flags[y * columns + x] |= CLIFF;
        }
      }
    }
  }

  for (const lake of water) {
    if (lake.points.length < 3 || !Number.isFinite(lake.height)) {
      continue;
    }
    const xs = lake.points.map(([x]) => x);
    const ys = lake.points.map(([, y]) => y);
    const low = [Math.max(0, Math.floor(Math.min(...xs) / CELL_SIZE) + border), Math.max(0, Math.floor(Math.min(...ys) / CELL_SIZE) + border)];
    const high = [Math.min(columns - 1, Math.ceil(Math.max(...xs) / CELL_SIZE) + border), Math.min(rows - 1, Math.ceil(Math.max(...ys) / CELL_SIZE) + border)];

    for (let row = low[1]; row <= high[1]; row++) {
      for (let column = low[0]; column <= high[0]; column++) {
        const x = toWorld(column) + CELL_SIZE / 2;
        const y = toWorld(row) + CELL_SIZE / 2;

        if (!isInsidePolygon(xs, ys, x, y)) {
          continue;
        }
        const depth = lake.height - getHeight(x, y);

        if (depth > 0) {
          flags[row * columns + column] |= depth > WADE_DEPTH ? WET | DEEP : WET;
        }
      }
    }
  }

  if (playable.length) {
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const x = toWorld(column) + CELL_SIZE / 2;
        const y = toWorld(row) + CELL_SIZE / 2;

        if (!playable.some(([highX, highY]) => x >= 0 && y >= 0 && x <= highX && y <= highY)) {
          flags[row * columns + column] |= BORDER;
        }
      }
    }
  }

  return { columns, rows, border, flags, playable, getHeight, getCell, getEdgeDistance };
};

export const isPassable = (ground: MapGround, cell: number): boolean =>
  cell >= 0 && cell < ground.flags.length && (ground.flags[cell] & (CLIFF | DEEP | BORDER)) === CLEAR;
