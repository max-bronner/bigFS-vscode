import type { MapCliffRecord, MapTextureClass } from '../../formats/map/mapBlendTiles';
import { TILE_PIXELS } from '../../formats/map/mapTextureClasses';
import { getCliffRecordClass } from './cellCliff';
import { createTileLayout } from './tileLayout';

export interface CliffRecordSource {
  width: number;
  height: number;
  heights: ArrayLike<number>;
  classes: readonly MapTextureClass[];
  getCliffClass(x: number, y: number): number | undefined;
  minRange?: number;
  leadClass?: number;
}

export interface BuiltCliffRecords {
  cliffs: Uint32Array;
  records: MapCliffRecord[];
}

export const CLIFF_RECORD_RANGE = 192;

export const SHEER_RANGE = 768;

const STEP_TEXELS = 40;

const SAMPLES_PER_CELL = 256;

const FACE_RINGS = 1;

const LOOSE_STEPS = 1.5;

const LOOSE_RINGS = 6;

const RELAX_SWEEPS = 64;

const CORNERS: readonly (readonly [number, number])[] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

interface CliffCell {
  cell: number;
  corners: number[];
  heights: number[];
}

type CliffEdge = [to: number, du: number, step: number];

const relaxLooseCorners = (laid: Map<number, [number, number]>, edges: Map<number, CliffEdge[]>) => {
  let loose = new Set<number>();

  for (const [corner, leads] of edges) {
    if (leads.some(([to, du, step]) => Math.abs(laid.get(to)![0] - laid.get(corner)![0] - du) > step * LOOSE_STEPS)) {
      loose.add(corner);
    }
  }
  for (let ring = 0; ring < LOOSE_RINGS && loose.size; ring++) {
    const grown = new Set(loose);

    for (const corner of loose) {
      for (const [to] of edges.get(corner)!) {
        grown.add(to);
      }
    }
    loose = grown;
  }
  for (let sweep = 0; sweep < RELAX_SWEEPS && loose.size; sweep++) {
    for (const corner of loose) {
      const leads = edges.get(corner)!;
      let u = 0;

      for (const [to, du] of leads) {
        u += laid.get(to)![0] - du;
      }
      laid.get(corner)![0] = u / leads.length;
    }
  }
};

export const buildCliffRecords = (source: CliffRecordSource): BuiltCliffRecords => {
  const { width, height, heights, classes, minRange = CLIFF_RECORD_RANGE } = source;
  const cliffs = new Uint32Array(width * height);
  const cellClass = new Int32Array(width * height).fill(-1);
  const offered = new Int32Array(width * height).fill(-1);

  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const textureClass = source.getCliffClass(x, y);

      if (textureClass === undefined || !(classes[textureClass]?.width > 0)) {
        continue;
      }

      const at = y * width + x;
      const [a, b, c, d] = [heights[at], heights[at + 1], heights[at + width + 1], heights[at + width]];
      const range = Math.max(a, b, c, d) - Math.min(a, b, c, d);

      if (range >= CLIFF_RECORD_RANGE) {
        offered[y * width + x] = textureClass;
        cellClass[y * width + x] = range >= minRange ? textureClass : -1;
      }
    }
  }
  for (let ring = 0; ring < FACE_RINGS && minRange > CLIFF_RECORD_RANGE; ring++) {
    const grown = cellClass.slice();

    for (let cell = 0; cell < cellClass.length; cell++) {
      const x = cell % width;

      if (cellClass[cell] < 0 && offered[cell] >= 0 && [cell + 1, cell - 1, cell + width, cell - width].some((next) => next >= 0 && next < cellClass.length && Math.abs((next % width) - x) <= 1 && cellClass[next] >= 0)) {
        grown[cell] = offered[cell];
      }
    }
    cellClass.set(grown);
  }

  const getGradient = (cell: number): [number, number] => {
    const [a, b, c, d] = [heights[cell], heights[cell + 1], heights[cell + width + 1], heights[cell + width]];

    return [(b - a + c - d) / 2, (d - a + c - b) / 2];
  };
  const built: { cell: number; textureClass: number; record: MapCliffRecord }[] = [];
  const queue = new Int32Array(width * height);
  const isQueued = new Uint8Array(width * height);

  for (let seed = 0; seed < cellClass.length; seed++) {
    if (cellClass[seed] < 0 || isQueued[seed]) {
      continue;
    }

    const laid = new Map<number, [number, number]>();
    const edges = new Map<number, CliffEdge[]>();
    const cells: CliffCell[] = [];
    const reachedUphill = new Map<number, [number, number]>();
    let head = 0;
    let tail = 0;

    queue[tail++] = seed;
    isQueued[seed] = 1;
    while (head < tail) {
      const cell = queue[head++];
      const x = cell % width;
      const y = (cell - x) / width;
      const step = STEP_TEXELS / (classes[cellClass[cell]].width * TILE_PIXELS);
      const rise = step / SAMPLES_PER_CELL;
      const corners = CORNERS.map(([dx, dy]) => (y + dy) * width + x + dx);
      const h = corners.map((at) => heights[at]);
      const [gx, gy] = getGradient(cell);
      const length = Math.hypot(gx, gy);
      const [upX, upY] = length > 0 ? [gx / length, gy / length] : (reachedUphill.get(cell) ?? [0, 1]);
      const getChange = (from: number, to: number): [number, number] => {
        const dx = CORNERS[to][0] - CORNERS[from][0];
        const dy = CORNERS[to][1] - CORNERS[from][1];
        const up = (h[to] - h[from]) * rise;
        const run = (dx * upX + dy * upY) * step;

        return [(dx * upY - dy * upX) * step, -(Math.abs(up) >= Math.abs(run) ? up : run)];
      };

      for (let corner = 0; corner < 4; corner++) {
        const next = (corner + 1) % 4;
        const [du] = getChange(corner, next);

        edges.set(corners[corner], [...(edges.get(corners[corner]) ?? []), [corners[next], du, step]]);
        edges.set(corners[next], [...(edges.get(corners[next]) ?? []), [corners[corner], -du, step]]);
      }
      if (!corners.some((at) => laid.has(at))) {
        laid.set(corners[0], [0.5, -h[0] * rise]);
      }
      while (corners.some((at) => !laid.has(at))) {
        for (let corner = 0; corner < 4; corner++) {
          const from = [(corner + 3) % 4, (corner + 1) % 4].find((side) => laid.has(corners[side]));

          if (!laid.has(corners[corner]) && from !== undefined) {
            const [u, v] = laid.get(corners[from])!;
            const [du, dv] = getChange(from, corner);

            laid.set(corners[corner], [u + du, v + dv]);
          }
        }
      }
      cells.push({ cell, corners, heights: h });

      for (const next of [cell + 1, cell - 1, cell + width, cell - width]) {
        if (next < 0 || next >= cellClass.length || Math.abs((next % width) - x) > 1 || cellClass[next] < 0 || isQueued[next]) {
          continue;
        }

        const [nextX, nextY] = getGradient(next);

        if (nextX * gx + nextY * gy >= 0) {
          isQueued[next] = 1;
          reachedUphill.set(next, [upX, upY]);
          queue[tail++] = next;
        }
      }
    }

    relaxLooseCorners(laid, edges);

    let low = Infinity;
    let high = -Infinity;

    for (const [, v] of laid.values()) {
      low = Math.min(low, v);
      high = Math.max(high, v);
    }

    const centre = 0.5 - (low + high) / 2;

    for (const { cell, corners, heights: h } of cells) {
      const uvs = corners.map((at) => laid.get(at)!);
      const shiftU = Math.floor(Math.min(...uvs.map(([u]) => u)));
      const shiftV = Math.floor(Math.min(...uvs.map(([, v]) => v + centre)));
      const textureClass = cellClass[cell];

      built.push({
        cell,
        textureClass,
        record: {
          tile: classes[textureClass].firstTile << 2,
          uvs: uvs.flatMap(([u, v]) => [Math.fround(u - shiftU), Math.fround(v + centre - shiftV)]),
          flip: Math.abs(h[0] - h[2]) < Math.abs(h[1] - h[3]) ? 0 : 1,
          unknown: 0,
        },
      });
    }
  }

  const counts = new Map<number, number>();

  for (const { textureClass } of built) {
    counts.set(textureClass, (counts.get(textureClass) ?? 0) + 1);
  }

  const first = source.leadClass ?? [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0];
  const ordered = [...built.filter((each) => each.textureClass === first), ...built.filter((each) => each.textureClass !== first)];

  ordered.forEach(({ cell }, index) => {
    cliffs[cell] = index + 1;
  });
  return { cliffs, records: ordered.map(({ record }) => record) };
};

export interface RebuiltCliffRecords {
  cliffs: Uint32Array;
  records: MapCliffRecord[];
}

export const rebuildCliffRecords = (
  source: CliffRecordSource,
  cliffs: ArrayLike<number>,
  records: readonly MapCliffRecord[],
  rect: { x: number; y: number; width: number; height: number },
  isKept: (x: number, y: number) => boolean = () => false,
): RebuiltCliffRecords => {
  const { width, height } = source;
  const x0 = Math.max(rect.x, 0);
  const y0 = Math.max(rect.y, 0);
  const x1 = Math.min(rect.x + rect.width, width - 1);
  const y1 = Math.min(rect.y + rect.height, height - 1);
  const columns = Math.max(x1 - x0, 0);
  const rows = Math.max(y1 - y0, 0);
  const out = new Uint32Array(rect.width * rect.height);

  if (!columns || !rows) {
    return { cliffs: out, records: records.slice() };
  }

  const heights = new Float64Array((columns + 1) * (rows + 1));

  for (let y = 0; y <= rows; y++) {
    for (let x = 0; x <= columns; x++) {
      heights[y * (columns + 1) + x] = source.heights[(y0 + y) * width + x0 + x];
    }
  }

  const built = buildCliffRecords({
    ...source,
    width: columns + 1,
    height: rows + 1,
    heights,
    getCliffClass: (x, y) => source.getCliffClass(x0 + x, y0 + y),
  });
  const isInside = (x: number, y: number) => x >= x0 && x < x1 && y >= y0 && y < y1 && !isKept(x, y);
  const isNamedOutside = new Uint8Array(records.length + 1);

  isNamedOutside[1] = 1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = cliffs[y * width + x];

      if (index > 0 && index <= records.length && !isInside(x, y)) {
        isNamedOutside[index] = 1;
      }
    }
  }

  const next = records.slice();
  const freed: number[] = [];

  for (let index = 1; index <= records.length; index++) {
    if (!isNamedOutside[index]) {
      freed.push(index);
    }
  }

  const isUsed = new Uint8Array(built.records.length + 1);

  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (isInside(x, y)) {
        isUsed[built.cliffs[(y - y0) * (columns + 1) + x - x0]] = 1;
      }
    }
  }

  const placed = new Uint32Array(built.records.length + 1);
  let taken = 0;

  built.records.forEach((record, at) => {
    if (isUsed[at + 1]) {
      const index = taken < freed.length ? freed[taken] : next.length + 1;

      taken++;
      next[index - 1] = record;
      placed[at + 1] = index;
    }
  });

  const unused = new Set(freed.slice(taken));

  while (next.length > 1 && unused.has(next.length)) {
    next.pop();
  }
  for (let y = rect.y; y < rect.y + rect.height; y++) {
    for (let x = rect.x; x < rect.x + rect.width; x++) {
      out[(y - rect.y) * rect.width + x - rect.x] = isInside(x, y)
        ? placed[built.cliffs[(y - y0) * (columns + 1) + x - x0]]
        : (cliffs[y * width + x] ?? 0);
    }
  }
  return { cliffs: out, records: next };
};

export const setCliffTexture = (
  cliffs: ArrayLike<number>,
  records: readonly MapCliffRecord[],
  classes: readonly MapTextureClass[],
  textureClass: number | undefined,
): BuiltCliffRecords => {
  const entry = textureClass === undefined ? undefined : classes[textureClass];

  if (!entry) {
    return { cliffs: new Uint32Array(cliffs.length), records: [] };
  }

  const layout = createTileLayout(classes);
  const found = records.findIndex((record) => getCliffRecordClass(layout, record) === textureClass);
  const moved = new Uint32Array(records.length + 1);
  let ordered: MapCliffRecord[];

  if (found < 0) {
    const side = Math.fround(STEP_TEXELS / (Math.max(entry.width, 1) * TILE_PIXELS));

    ordered = [{ tile: entry.firstTile << 2, uvs: [0, side, side, side, side, 0, 0, 0], flip: 0, unknown: 0 }, ...records];
    records.forEach((_, at) => (moved[at + 1] = at + 2));
  } else {
    ordered = [records[found], ...records.slice(0, found), ...records.slice(found + 1)];
    records.forEach((_, at) => (moved[at + 1] = at === found ? 1 : at < found ? at + 2 : at + 1));
  }
  return { cliffs: Uint32Array.from(cliffs, (index) => moved[index] ?? 0), records: ordered };
};
