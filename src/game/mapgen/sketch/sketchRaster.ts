import type { LayoutSketch, SketchLine, SketchMarker, SketchSymmetry } from './layoutSketch';
import { getLineDistance, smoothOutline, smoothStroke, type SketchPoint } from './sketchGeometry';

export const SKETCH_GROUNDS = ['none', 'water', 'high', 'mountains', 'low'] as const;

export type SketchGround = (typeof SKETCH_GROUNDS)[number];

export const SKETCH_SIDE = 128;

const MIN_SKETCH_SIDE = 16;

export interface SketchGridLine {
  line: SketchLine;
  points: SketchPoint[];
  width: number;
}

export interface SketchGrid {
  columns: number;
  rows: number;
  ground: Uint8Array;
  rivers: Uint8Array;
  cliffs: Uint8Array;
  forests: Uint8Array;
  paths: Uint8Array;
  biomes: Uint8Array;
  biomeIds: string[];
  starts: SketchPoint[];
  lines: SketchGridLine[];
  markers: { marker: Exclude<SketchMarker, 'start'>; point: SketchPoint }[];
  symmetry: SketchSymmetry;
}

export type SketchLayer = 'ground' | 'rivers' | 'cliffs' | 'forests' | 'paths' | 'biomes';

export const SKETCH_LAYERS: readonly SketchLayer[] = ['ground', 'rivers', 'cliffs', 'forests', 'paths', 'biomes'];

export const getSketchSize = (playableWidth: number, playableHeight: number): { columns: number; rows: number } => {
  const longer = Math.max(playableWidth, playableHeight, 1);
  const side = (length: number) => Math.max(MIN_SKETCH_SIDE, Math.min(SKETCH_SIDE, Math.round((SKETCH_SIDE * Math.max(length, 1)) / longer)));

  return { columns: side(playableWidth), rows: side(playableHeight) };
};

export const createSketchGrid = (columns: number, rows: number): SketchGrid => {
  const cells = columns * rows;
  const layer = () => new Uint8Array(cells);

  return { columns, rows, ground: layer(), rivers: layer(), cliffs: layer(), forests: layer(), paths: layer(), biomes: layer(), biomeIds: [], starts: [], lines: [], markers: [], symmetry: 'none' };
};

const fillOutline = (grid: SketchGrid, outline: readonly SketchPoint[], fill: (at: number) => void): void => {
  const ys = outline.map(([, y]) => y);

  for (let row = Math.max(0, Math.floor(Math.min(...ys))); row <= Math.min(grid.rows - 1, Math.ceil(Math.max(...ys))); row++) {
    const y = row + 0.5;
    const crossings: number[] = [];

    for (let at = 0, before = outline.length - 1; at < outline.length; before = at++) {
      const [[ax, ay], [bx, by]] = [outline[at], outline[before]];

      if (ay > y !== by > y) {
        crossings.push(ax + ((bx - ax) * (y - ay)) / (by - ay));
      }
    }
    crossings.sort((a, b) => a - b);
    for (let pair = 0; pair + 1 < crossings.length; pair += 2) {
      for (let column = Math.max(0, Math.ceil(crossings[pair] - 0.5)); column <= Math.min(grid.columns - 1, Math.floor(crossings[pair + 1] - 0.5)); column++) {
        fill(row * grid.columns + column);
      }
    }
  }
};

const strokeLine = (grid: SketchGrid, line: readonly SketchPoint[], halfWidth: number, fill: (at: number) => void): void => {
  const reach = Math.max(0.5, halfWidth);
  const xs = line.map(([x]) => x);
  const ys = line.map(([, y]) => y);

  for (let row = Math.max(0, Math.floor(Math.min(...ys) - reach)); row <= Math.min(grid.rows - 1, Math.ceil(Math.max(...ys) + reach)); row++) {
    for (let column = Math.max(0, Math.floor(Math.min(...xs) - reach)); column <= Math.min(grid.columns - 1, Math.ceil(Math.max(...xs) + reach)); column++) {
      if (getLineDistance([column + 0.5, row + 0.5], line) <= reach) {
        fill(row * grid.columns + column);
      }
    }
  }
};

export const rasterizeSketch = (sketch: LayoutSketch, columns: number, rows: number): SketchGrid => {
  const grid = createSketchGrid(columns, rows);
  const longer = Math.max(columns, rows);
  const toCells = ([u, v]: SketchPoint): SketchPoint => [u * columns, v * rows];

  grid.symmetry = sketch.symmetry;
  for (const shape of sketch.shapes) {
    if (shape.kind === 'area') {
      const outline = (shape.isSmooth ? smoothOutline(shape.points) : shape.points).map(toCells);

      if (shape.area === 'forest') {
        fillOutline(grid, outline, (at) => (grid.forests[at] = 1));
      } else if (shape.area === 'biome') {
        let code = grid.biomeIds.indexOf(shape.biome ?? '') + 1;

        if (!code && shape.biome) {
          code = grid.biomeIds.push(shape.biome);
        }
        fillOutline(grid, outline, (at) => (grid.biomes[at] = code));
      } else {
        const code = SKETCH_GROUNDS.indexOf(shape.area);

        fillOutline(grid, outline, (at) => (grid.ground[at] = code));
      }
    } else if (shape.kind === 'line') {
      const points = smoothStroke(shape.points);
      const layer = shape.line === 'path' ? grid.paths : shape.line === 'river' ? grid.rivers : grid.cliffs;

      grid.lines.push({ line: shape.line, points, width: shape.width });
      strokeLine(grid, points.map(toCells), (shape.width * longer) / 2, (at) => (layer[at] = 1));
    } else if (shape.marker === 'start') {
      grid.starts.push([...shape.point]);
    } else {
      grid.markers.push({ marker: shape.marker, point: [...shape.point] });
    }
  }
  const mountains = SKETCH_GROUNDS.indexOf('mountains');

  grid.paths.forEach((value, at) => {
    if (value) {
      grid.forests[at] = 0;
      grid.ground[at] = grid.ground[at] === mountains ? 0 : grid.ground[at];
    }
  });
  return grid;
};
