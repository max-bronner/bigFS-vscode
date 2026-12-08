import { CELL_SIZE, WADE_DEPTH, isInsidePolygon } from '../../formats/map/mapGround';
import { CLIFF_RANGE } from '../../formats/map/mapTerrain';

const IMPASSABLE_BIT = 1;
const EXTRA_PASSABLE_BIT = 1 << 4;

const START_RINGS = 8;

export interface SurveyWater {
  height: number;
  points: readonly (readonly [number, number])[];
  isRiver: boolean;
}

export interface SurveyGroundInput {
  width: number;
  height: number;
  border: number;
  boundaries: readonly (readonly [number, number])[];
  samples: ArrayLike<number>;
  verticalScale: number;
  planes?: ArrayLike<number>;
  water: readonly SurveyWater[];
  starts: readonly (readonly [number, number])[];
}

export interface SurveyGround {
  columns: number;
  rows: number;
  border: number;
  playable: [number, number];
  playCount: number;
  inPlay: Uint8Array;
  cellHeight: Float32Array;
  slope: Float32Array;
  impassable: Uint8Array;
  depth: Float32Array;
  waterKind: Uint8Array;
  passable: Uint8Array;
  labels: Int32Array;
  reached: Uint8Array;
  reachedCount: number;
  startCells: number[];
  getCell(x: number, y: number): number;
  getCentre(cell: number): [number, number];
}

export const getNeighbourSteps = (columns: number): number[] => [-columns - 1, -columns, -columns + 1, -1, 1, columns - 1, columns, columns + 1];

export const labelMask = (mask: Uint8Array, columns: number, rows: number): { labels: Int32Array; sizes: number[] } => {
  const count = columns * rows;
  const labels = new Int32Array(count);
  const queue = new Int32Array(count);
  const sizes = [0];

  for (let seed = 0; seed < count; seed++) {
    if (labels[seed] || !mask[seed]) {
      continue;
    }
    const id = sizes.length;
    let head = 0;
    let tail = 0;

    labels[seed] = id;
    queue[tail++] = seed;
    while (head < tail) {
      const cell = queue[head++];
      const x = cell % columns;
      const y = (cell - x) / columns;

      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          const next = ny * columns + nx;

          if (nx >= 0 && ny >= 0 && nx < columns && ny < rows && !labels[next] && mask[next]) {
            labels[next] = id;
            queue[tail++] = next;
          }
        }
      }
    }
    sizes.push(tail);
  }
  return { labels, sizes };
};

export const readSurveyGround = (input: SurveyGroundInput): SurveyGround => {
  const { width, height, border, samples, planes } = input;
  const columns = Math.max(0, width - 1);
  const rows = Math.max(0, height - 1);
  const count = columns * rows;
  const scale = Math.abs(input.verticalScale) || 0;
  const usable = input.boundaries.find(([x, y]) => x > 0 && y > 0);
  const playable: [number, number] = usable ? [usable[0], usable[1]] : [columns - 2 * border, rows - 2 * border];
  const sampleAt = (x: number, y: number) => (samples[Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))] ?? 0) * scale;
  const planeAt = (cell: number) => (planes ? (planes[Math.floor(cell / columns) * width + (cell % columns)] ?? 0) : 0);
  const inPlay = new Uint8Array(count);
  const cellHeight = new Float32Array(count);
  const slope = new Float32Array(count);
  const impassable = new Uint8Array(count);
  const extra = new Uint8Array(count);
  let playCount = 0;

  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      const cell = y * columns + x;
      const corners = [sampleAt(x, y), sampleAt(x + 1, y), sampleAt(x, y + 1), sampleAt(x + 1, y + 1)];
      const range = Math.max(...corners) - Math.min(...corners);
      const px = x - border;
      const py = y - border;

      cellHeight[cell] = (corners[0] + corners[1] + corners[2] + corners[3]) / 4;
      slope[cell] = range / CELL_SIZE;
      inPlay[cell] = px >= 0 && py >= 0 && px < playable[0] && py < playable[1] ? 1 : 0;
      playCount += inPlay[cell];
      if (planes) {
        extra[cell] = planeAt(cell) & EXTRA_PASSABLE_BIT ? 1 : 0;
        impassable[cell] = planeAt(cell) & IMPASSABLE_BIT && !extra[cell] ? 1 : 0;
      } else {
        impassable[cell] = range > CLIFF_RANGE ? 1 : 0;
      }
    }
  }

  const getCell = (x: number, y: number) => {
    const cx = Math.floor(x / CELL_SIZE) + border;
    const cy = Math.floor(y / CELL_SIZE) + border;

    return cx < 0 || cy < 0 || cx >= columns || cy >= rows ? -1 : cy * columns + cx;
  };
  const getCentre = (cell: number): [number, number] => [((cell % columns) - border + 0.5) * CELL_SIZE, (Math.floor(cell / columns) - border + 0.5) * CELL_SIZE];

  const depth = new Float32Array(count);
  const waterKind = new Uint8Array(count);

  for (const body of input.water) {
    if (body.points.length < 3 || !Number.isFinite(body.height)) {
      continue;
    }
    const xs = body.points.map(([x]) => x);
    const ys = body.points.map(([, y]) => y);
    const x0 = Math.max(0, Math.floor(Math.min(...xs) / CELL_SIZE) + border);
    const x1 = Math.min(columns - 1, Math.floor(Math.max(...xs) / CELL_SIZE) + border);
    const y0 = Math.max(0, Math.floor(Math.min(...ys) / CELL_SIZE) + border);
    const y1 = Math.min(rows - 1, Math.floor(Math.max(...ys) / CELL_SIZE) + border);

    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const cell = cy * columns + cx;
        const [wx, wy] = getCentre(cell);

        if (!isInsidePolygon(xs, ys, wx, wy)) {
          continue;
        }
        waterKind[cell] |= body.isRiver ? 2 : 1;
        depth[cell] = Math.max(depth[cell], body.height - cellHeight[cell]);
      }
    }
  }

  const passable = new Uint8Array(count);
  const steps = getNeighbourSteps(columns);

  for (let cell = 0; cell < count; cell++) {
    if (!inPlay[cell] || impassable[cell] || depth[cell] > WADE_DEPTH) {
      continue;
    }
    const x = cell % columns;
    let isClear = true;

    for (const step of steps) {
      const next = cell + step;

      if (next >= 0 && next < count && Math.abs((next % columns) - x) <= 1 && impassable[next] && !extra[cell]) {
        isClear = false;
        break;
      }
    }
    passable[cell] = isClear ? 1 : 0;
  }

  const { labels, sizes } = labelMask(passable, columns, rows);
  const startCells = input.starts.map(([x, y]) => findLabelledCell(labels, columns, rows, getCell(x, y)));
  const startRegions = new Set(startCells.filter((cell) => cell >= 0).map((cell) => labels[cell]));

  if (!startRegions.size && sizes.length > 1) {
    startRegions.add(sizes.indexOf(Math.max(...sizes.slice(1))));
  }

  const reached = new Uint8Array(count);
  let reachedCount = 0;

  for (let cell = 0; cell < count; cell++) {
    if (labels[cell] && startRegions.has(labels[cell])) {
      reached[cell] = 1;
      reachedCount++;
    }
  }

  return {
    columns,
    rows,
    border,
    playable,
    playCount,
    inPlay,
    cellHeight,
    slope,
    impassable,
    depth,
    waterKind,
    passable,
    labels,
    reached,
    reachedCount,
    startCells,
    getCell,
    getCentre,
  };
};

const findLabelledCell = (labels: Int32Array, columns: number, rows: number, cell: number): number => {
  if (cell < 0 || labels[cell]) {
    return cell;
  }
  const x0 = cell % columns;
  const y0 = (cell - x0) / columns;

  for (let ring = 1; ring <= START_RINGS; ring++) {
    for (let dy = -ring; dy <= ring; dy++) {
      for (let dx = -ring; dx <= ring; dx++) {
        const x = x0 + dx;
        const y = y0 + dy;

        if (Math.max(Math.abs(dx), Math.abs(dy)) === ring && x >= 0 && y >= 0 && x < columns && y < rows && labels[y * columns + x]) {
          return y * columns + x;
        }
      }
    }
  }
  return -1;
};
