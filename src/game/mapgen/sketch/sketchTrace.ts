import { DEFAULT_LINE_WIDTHS, MAX_SKETCH_BIOMES, MAX_SKETCH_SHAPES, MAX_SKETCH_STARTS, decodeLayoutSketch, type LayoutSketch, type SketchArea, type SketchShape } from './layoutSketch';
import { simplifyStroke, type SketchPoint } from './sketchGeometry';
import { SKETCH_GROUNDS, SKETCH_SIDE, createSketchGrid, type SketchGrid } from './sketchRaster';

const LEAST_CELLS = 4;

const TRACE_TOLERANCE = 0.8;

const listPatches = (mask: Uint8Array, columns: number, rows: number): number[][] => {
  const seen = new Uint8Array(mask.length);
  const patches: number[][] = [];

  for (let first = 0; first < mask.length; first++) {
    if (!mask[first] || seen[first]) {
      continue;
    }
    const patch = [first];

    seen[first] = 1;
    for (let at = 0; at < patch.length; at++) {
      const cell = patch[at];
      const [x, y] = [cell % columns, Math.floor(cell / columns)];

      for (const next of [x > 0 ? cell - 1 : -1, x + 1 < columns ? cell + 1 : -1, y > 0 ? cell - columns : -1, y + 1 < rows ? cell + columns : -1]) {
        if (next >= 0 && mask[next] && !seen[next]) {
          seen[next] = 1;
          patch.push(next);
        }
      }
    }
    patches.push(patch);
  }
  return patches;
};

const traceOuterEdge = (patch: readonly number[], columns: number): SketchPoint[] => {
  const inside = new Set(patch);
  const key = (x: number, y: number) => y * (columns + 1) + x;
  const sides = new Map<number, number[]>();
  const add = (x0: number, y0: number, x1: number, y1: number) => {
    const from = key(x0, y0);

    sides.set(from, [...(sides.get(from) ?? []), key(x1, y1)]);
  };

  for (const cell of patch) {
    const [x, y] = [cell % columns, Math.floor(cell / columns)];

    if (y === 0 || !inside.has(cell - columns)) add(x, y, x + 1, y);
    if (x === columns - 1 || !inside.has(cell + 1)) add(x + 1, y, x + 1, y + 1);
    if (!inside.has(cell + columns)) add(x + 1, y + 1, x, y + 1);
    if (x === 0 || !inside.has(cell - 1)) add(x, y + 1, x, y);
  }
  let best: number[] = [];

  for (const start of [...sides.keys()]) {
    while (sides.get(start)?.length) {
      const loop = [start];

      for (let at = sides.get(start)!.pop()!; at !== start; ) {
        loop.push(at);
        const next = sides.get(at)?.pop();

        if (next === undefined) {
          break;
        }
        at = next;
      }
      best = loop.length > best.length ? loop : best;
    }
  }
  return best.map((corner): SketchPoint => [corner % (columns + 1), Math.floor(corner / (columns + 1))]);
};

const traceOutlines = (mask: Uint8Array, columns: number, rows: number): SketchPoint[][] =>
  listPatches(mask, columns, rows)
    .filter((patch) => patch.length >= LEAST_CELLS)
    .map((patch) => {
      const edge = traceOuterEdge(patch, columns);
      const simple = simplifyStroke([...edge, edge[0]], TRACE_TOLERANCE).slice(0, -1);

      return simple.map(([x, y]): SketchPoint => [x / columns, y / rows]);
    })
    .filter((outline) => outline.length >= 3);

export const traceStrokes = (mask: Uint8Array, columns: number, rows: number): SketchPoint[][] => {
  const neighbours = (cell: number): number[] => {
    const [x, y] = [cell % columns, Math.floor(cell / columns)];
    const found: number[] = [];

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if ((dx || dy) && x + dx >= 0 && y + dy >= 0 && x + dx < columns && y + dy < rows && mask[(y + dy) * columns + x + dx]) {
          found.push((y + dy) * columns + x + dx);
        }
      }
    }
    return found;
  };
  const walk = (from: number) => {
    const parent = new Map<number, number>([[from, -1]]);
    const queue = [from];

    for (let at = 0; at < queue.length; at++) {
      for (const next of neighbours(queue[at])) {
        if (!parent.has(next)) {
          parent.set(next, queue[at]);
          queue.push(next);
        }
      }
    }
    return { last: queue[queue.length - 1], parent, cells: queue };
  };
  const grouped = new Uint8Array(mask.length);
  const lines: SketchPoint[][] = [];

  for (let first = 0; first < mask.length; first++) {
    if (!mask[first] || grouped[first]) {
      continue;
    }
    const { last: end, cells } = walk(first);

    cells.forEach((cell) => (grouped[cell] = 1));
    if (cells.length < LEAST_CELLS) {
      continue;
    }
    const { last: other, parent } = walk(end);
    const way: SketchPoint[] = [];

    for (let cell = other; cell >= 0; cell = parent.get(cell)!) {
      way.push([((cell % columns) + 0.5) / columns, (Math.floor(cell / columns) + 0.5) / rows]);
    }
    lines.push(simplifyStroke(way, TRACE_TOLERANCE / Math.max(columns, rows)));
  }
  return lines;
};

export const traceSketchGrid = (grid: SketchGrid): LayoutSketch => {
  const { columns, rows } = grid;
  const shapes: SketchShape[] = [];
  const addAreas = (mask: Uint8Array, area: SketchArea, biome?: string) => {
    for (const points of traceOutlines(mask, columns, rows)) {
      shapes.push({ kind: 'area', area, points, isSmooth: true, ...(biome ? { biome } : {}) });
    }
  };

  grid.biomeIds.forEach((id, at) => id && addAreas(Uint8Array.from(grid.biomes, (code) => (code === at + 1 ? 1 : 0)), 'biome', id));
  for (const area of ['low', 'high', 'mountains', 'water'] as const) {
    addAreas(Uint8Array.from(grid.ground, (code) => (code === SKETCH_GROUNDS.indexOf(area) ? 1 : 0)), area);
  }
  addAreas(grid.forests, 'forest');
  for (const [line, mask] of [['path', grid.paths], ['river', grid.rivers], ['cliff', grid.cliffs]] as const) {
    for (const points of traceStrokes(mask, columns, rows)) {
      shapes.push({ kind: 'line', line, points, width: DEFAULT_LINE_WIDTHS[line] });
    }
  }
  const starts = grid.starts.slice(0, MAX_SKETCH_STARTS).map((point): SketchShape => ({ kind: 'marker', marker: 'start', point: [...point] }));

  return { version: 2, symmetry: grid.symmetry, shapes: [...starts, ...shapes.slice(0, MAX_SKETCH_SHAPES - starts.length)] };
};

const MAX_LAYER_TEXT = SKETCH_SIDE * SKETCH_SIDE * 8;

const decodeRuns = (text: unknown, cells: number, limit: number): Uint8Array | undefined => {
  if (typeof text !== 'string' || text.length > MAX_LAYER_TEXT) {
    return undefined;
  }
  const values = new Uint8Array(cells);
  let at = 0;

  for (const run of text ? text.split(',') : []) {
    const [count, value] = run.split('.').map((part) => parseInt(part, 36));

    if (!Number.isInteger(count) || !Number.isInteger(value) || count < 1 || value < 0 || value >= limit || at + count > cells) {
      return undefined;
    }
    values.fill(value, at, at + count);
    at += count;
  }
  return at === cells ? values : undefined;
};

const isShare = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;

const readRasterSketch = (value: object, isBiome: (id: string) => boolean): LayoutSketch | undefined => {
  const given = value as Record<string, unknown>;
  const isSide = (side: unknown): side is number => typeof side === 'number' && Number.isInteger(side) && side >= 1 && side <= SKETCH_SIDE;

  if (!isSide(given.columns) || !isSide(given.rows)) {
    return undefined;
  }
  const grid = createSketchGrid(given.columns, given.rows);
  const cells = grid.columns * grid.rows;
  const biomeIds = (Array.isArray(given.biomeIds) ? given.biomeIds.slice(0, MAX_SKETCH_BIOMES) : []).map((id) => (typeof id === 'string' && isBiome(id) ? id : ''));
  const layers = [decodeRuns(given.ground, cells, 4), decodeRuns(given.rivers, cells, 2), decodeRuns(given.cliffs, cells, 2), decodeRuns(given.forests, cells, 2), decodeRuns(given.biomes, cells, biomeIds.length + 1)];

  if (layers.some((layer) => !layer)) {
    return undefined;
  }
  [grid.ground, grid.rivers, grid.cliffs, grid.forests, grid.biomes] = layers as Uint8Array[];
  grid.biomeIds = biomeIds;
  grid.starts = (Array.isArray(given.starts) ? given.starts.slice(0, MAX_SKETCH_STARTS) : [])
    .filter((start): start is [number, number] => Array.isArray(start) && start.length === 2 && isShare(start[0]) && isShare(start[1]))
    .map(([u, v]): SketchPoint => [u, v]);
  return traceSketchGrid(grid);
};

export const readLayoutSketch = (value: unknown, isBiome: (id: string) => boolean = () => true): LayoutSketch | undefined =>
  decodeLayoutSketch(value, isBiome) ?? (value && typeof value === 'object' ? readRasterSketch(value, isBiome) : undefined);
