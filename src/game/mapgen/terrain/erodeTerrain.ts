import { CELL_SIZE } from '../../../formats/map/mapGround';
import type { LayoutAnchors } from '../layoutAnchors';
import { createRandom } from '../noise';
import { measureChamfer, type PlanGrid } from '../plan/planGrid';

const DROPLETS_PER_SAMPLE = 0.7;

const CANONICAL_STRIDE = 3;

const LIFETIME = 30;

const INERTIA = 0.05;

const CAPACITY = 4;
const LEAST_SLOPE = 0.01;

const ERODE_RATE = 0.3;
const DEPOSIT_RATE = 0.3;

const EVAPORATION = 0.01;
const GRAVITY = 4;

const BRUSH_RADIUS = 2;

const FEATHER = 2;
const FOOT_BAND = 2;

const FOOT_RISE = 15;

const THERMAL_PASSES = 30;
const TALUS = 1.2;
const THERMAL_RATE = 0.4;

export interface ErosionInput {
  grid: PlanGrid;
  anchors: LayoutAnchors;
  wild: Uint8Array;
  kept: Uint8Array;
  seed: number;
}

export interface ErosionReport {
  droplets: number;
  masked: number;
}

export const erodeTerrain = (heights: Float32Array, input: ErosionInput): ErosionReport => {
  const { grid, anchors, wild, kept, seed } = input;
  const { width, height } = grid;
  const count = width * height;
  const before = Float32Array.from(heights);
  const inward = measureChamfer(wild, width, height, 0);
  const outward = measureChamfer(wild, width, height, 1);
  const strength = new Float32Array(count);
  const isOpen = new Uint8Array(count);

  for (let at = 0; at < count; at++) {
    if (wild[at] && !kept[at]) {
      strength[at] = Math.min(1, inward[at] / FEATHER);
      isOpen[at] = 1;
    } else if (wild[at]) {
      continue;
    } else if (outward[at] <= FOOT_BAND && !kept[at]) {
      isOpen[at] = 1;
    }
  }
  const map = Float32Array.from(heights, (value) => value / CELL_SIZE);
  const random = createRandom(seed, 0xe205);
  const wildSamples: number[] = [];

  for (let at = 0; at < count; at++) {
    if (strength[at] > 0) {
      wildSamples.push(at);
    }
  }
  const brush = listBrush(BRUSH_RADIUS);
  const sampled = wildSamples.filter((_, index) => index % CANONICAL_STRIDE === 0);
  const canonical = sampled.filter((at) => {
    const [x, y] = grid.toWorld(at % width, Math.floor(at / width));

    return anchors.imageKind === 'none' || anchors.isCanonical(x, y);
  });
  const images = Math.max(1, sampled.length / Math.max(1, canonical.length));
  const rounds = canonical.length ? Math.round((wildSamples.length * DROPLETS_PER_SAMPLE) / images) : 0;
  let droplets = 0;

  for (let round = 0; round < rounds; round++) {
    const at = canonical[random.nextUint32() % canonical.length];
    const jitterX = random.next() - 0.5;
    const jitterY = random.next() - 0.5;
    const [x, y] = grid.toWorld((at % width) + jitterX, Math.floor(at / width) + jitterY);

    for (const [ix, iy] of anchors.imageKind === 'none' ? [[x, y] as const] : anchors.getImages(x, y)) {
      const [column, row] = grid.toSample(ix, iy);

      runDroplet(map, width, height, column, row, strength, isOpen, brush);
      droplets++;
    }
  }
  relaxSlopes(map, width, height, isOpen);

  for (let at = 0; at < count; at++) {
    const eroded = map[at] * CELL_SIZE;

    if (wild[at] && !kept[at]) {
      heights[at] = eroded;
    } else if (isOpen[at] && !wild[at]) {
      heights[at] = Math.max(before[at], Math.min(eroded, before[at] + FOOT_RISE));
    } else {
      heights[at] = before[at];
    }
  }
  return { droplets, masked: isOpen.reduce((sum, value) => sum + value, 0) };
};

const listBrush = (radius: number): { dx: number; dy: number; weight: number }[] => {
  const cells: { dx: number; dy: number; weight: number }[] = [];

  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const distance = Math.hypot(dx, dy);

      if (distance <= radius) {
        cells.push({ dx, dy, weight: radius - distance + 0.5 });
      }
    }
  }
  const total = cells.reduce((sum, cell) => sum + cell.weight, 0);

  return cells.map((cell) => ({ ...cell, weight: cell.weight / total }));
};

const sampleHeight = (map: Float32Array, width: number, x: number, y: number): [number, number, number] => {
  const column = Math.floor(x);
  const row = Math.floor(y);
  const u = x - column;
  const v = y - row;
  const at = row * width + column;
  const a = map[at];
  const b = map[at + 1];
  const c = map[at + width];
  const d = map[at + width + 1];

  return [a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v, (b - a) * (1 - v) + (d - c) * v, (c - a) * (1 - u) + (d - b) * u];
};

const runDroplet = (
  map: Float32Array,
  width: number,
  height: number,
  startX: number,
  startY: number,
  strength: Float32Array,
  isOpen: Uint8Array,
  brush: readonly { dx: number; dy: number; weight: number }[],
): void => {
  let x = startX;
  let y = startY;
  let directionX = 0;
  let directionY = 0;
  let speed = 1;
  let water = 1;
  let sediment = 0;

  for (let step = 0; step < LIFETIME; step++) {
    const column = Math.floor(x);
    const row = Math.floor(y);

    if (column < 1 || row < 1 || column >= width - 2 || row >= height - 2 || !isOpen[row * width + column]) {
      return;
    }
    const u = x - column;
    const v = y - row;
    const [here, gradientX, gradientY] = sampleHeight(map, width, x, y);

    directionX = directionX * INERTIA - gradientX * (1 - INERTIA);
    directionY = directionY * INERTIA - gradientY * (1 - INERTIA);
    const length = Math.hypot(directionX, directionY);

    if (length < 1e-6) {
      return;
    }
    directionX /= length;
    directionY /= length;
    const nextX = x + directionX;
    const nextY = y + directionY;

    if (nextX < 1 || nextY < 1 || nextX >= width - 2 || nextY >= height - 2) {
      return;
    }
    const fall = here - sampleHeight(map, width, nextX, nextY)[0];
    const capacity = Math.max(fall, LEAST_SLOPE) * speed * water * CAPACITY;
    const at = row * width + column;

    if (sediment > capacity || fall < 0) {
      const amount = fall < 0 ? Math.min(-fall, sediment) : (sediment - capacity) * DEPOSIT_RATE;
      const weights = [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v];
      const cells = [at, at + 1, at + width, at + width + 1];
      let laid = 0;

      cells.forEach((cell, index) => {
        if (isOpen[cell]) {
          map[cell] += amount * weights[index];
          laid += amount * weights[index];
        }
      });
      sediment -= laid;
    } else {
      const amount = Math.min((capacity - sediment) * ERODE_RATE, fall);

      for (const { dx, dy, weight } of brush) {
        const cell = (row + dy) * width + column + dx;
        const taken = amount * weight * (strength[cell] ?? 0);

        if (taken > 0) {
          map[cell] -= taken;
          sediment += taken;
        }
      }
    }
    speed = Math.sqrt(Math.max(0, speed * speed + fall * GRAVITY));
    water *= 1 - EVAPORATION;
    x = nextX;
    y = nextY;
  }
};

const relaxSlopes = (map: Float32Array, width: number, height: number, isOpen: Uint8Array): void => {
  const offsets = [1, -1, width, -width];
  const moves = new Float32Array(map.length);

  for (let pass = 0; pass < THERMAL_PASSES; pass++) {
    moves.fill(0);
    for (let row = 1; row < height - 1; row++) {
      for (let column = 1; column < width - 1; column++) {
        const at = row * width + column;

        if (!isOpen[at]) {
          continue;
        }
        for (const offset of offsets) {
          const next = at + offset;
          const excess = map[at] - map[next] - TALUS;

          if (excess > 0 && isOpen[next]) {
            const moved = (excess * THERMAL_RATE) / 4;

            moves[at] -= moved;
            moves[next] += moved;
          }
        }
      }
    }
    for (let at = 0; at < map.length; at++) {
      map[at] += moves[at];
    }
  }
};
