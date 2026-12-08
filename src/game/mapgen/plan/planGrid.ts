import { CELL_SIZE } from '../../../formats/map/mapGround';
import { sampleSymmetricNoise, type LayoutAnchors, type WorldPoint } from '../layoutAnchors';
import { getValueNoise } from '../noise';

const LATTICE_STEPS: [number, number] = [2, 8];

const POINTS_PER_FEATURE = 4;

const sampledFields = new WeakMap<LayoutAnchors, Map<string, Float32Array>>();

export interface PlanGrid {
  width: number;
  height: number;
  border: number;
  toWorld(column: number, row: number): WorldPoint;
  toSample(x: number, y: number): [number, number];
  getEdgeDistance(x: number, y: number): number;
}

export interface FieldSpec {
  scale: number;
  seed: number;
  octaves: number;
  isRidged?: boolean;
}

export const createPlanGrid = (width: number, height: number, border: number): PlanGrid => {
  const playX = (width - 2 * border) * CELL_SIZE;
  const playY = (height - 2 * border) * CELL_SIZE;

  return {
    width,
    height,
    border,
    toWorld: (column, row) => [(column - border) * CELL_SIZE, (row - border) * CELL_SIZE],
    toSample: (x, y) => [x / CELL_SIZE + border, y / CELL_SIZE + border],
    getEdgeDistance: (x, y) => Math.min(x, y, playX - x, playY - y),
  };
};

const toRidge = (value: number) => (1 - Math.abs(2 * value - 1)) ** 2;

export const sampleField = (grid: PlanGrid, anchors: LayoutAnchors, spec: FieldSpec): Float32Array => {
  const key = `${grid.width} ${grid.height} ${grid.border} ${spec.scale} ${spec.seed} ${spec.octaves} ${spec.isRidged ? 1 : 0}`;
  const kept = sampledFields.get(anchors) ?? new Map<string, Float32Array>();
  const found = kept.get(key);

  if (found) {
    return found;
  }
  sampledFields.set(anchors, kept);

  const finest = spec.scale / 2 ** (spec.octaves - 1) / CELL_SIZE;
  const step = Math.min(LATTICE_STEPS[1], Math.max(LATTICE_STEPS[0], Math.floor(finest / POINTS_PER_FEATURE)));
  const [cx, cy] = grid.toSample(...anchors.imageCentre);
  const x0 = cx - Math.ceil(cx / step) * step;
  const y0 = cy - Math.ceil(cy / step) * step;
  const columns = Math.ceil((grid.width - x0) / step) + 2;
  const rows = Math.ceil((grid.height - y0) / step) + 2;
  const lattice = new Float32Array(columns * rows);
  const sampleOctaves = (x: number, y: number) => {
    let total = 0;
    let weight = 1;
    let weights = 0;

    for (let octave = 0; octave < spec.octaves; octave++) {
      const scale = spec.scale / 2 ** octave;
      const value = sampleSymmetricNoise(anchors.getImages(x, y), (ix, iy) => getValueNoise(ix, iy, scale, spec.seed + octave * 7919));

      total += (spec.isRidged ? toRidge(value) : value) * weight;
      weights += weight;
      weight *= 0.5;
    }
    return total / weights;
  };

  const isSampled = new Uint8Array(columns * rows);
  const readLattice = (column: number, row: number): number => {
    const at = row * columns + column;

    if (!isSampled[at]) {
      lattice[at] = sampleOctaves(...grid.toWorld(x0 + column * step, y0 + row * step));
      isSampled[at] = 1;
    }
    return lattice[at];
  };

  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const point = grid.toWorld(x0 + column * step, y0 + row * step);
      const canonical = anchors.imageKind === 'none' || anchors.isCanonical(...point) ? undefined : anchors.getImages(...point).find((image) => anchors.isCanonical(...image));

      if (!canonical) {
        readLattice(column, row);
        continue;
      }
      const [sx, sy] = grid.toSample(...canonical);
      const fx = Math.min(columns - 1.001, Math.max(0, (sx - x0) / step));
      const fy = Math.min(rows - 1.001, Math.max(0, (sy - y0) / step));
      const lx = Math.floor(fx);
      const ly = Math.floor(fy);
      const [tx, ty] = [fx - lx, fy - ly];
      const bottom = readLattice(lx, ly) + (readLattice(lx + 1, ly) - readLattice(lx, ly)) * tx;
      const top = readLattice(lx, ly + 1) + (readLattice(lx + 1, ly + 1) - readLattice(lx, ly + 1)) * tx;

      lattice[row * columns + column] = bottom + (top - bottom) * ty;
      isSampled[row * columns + column] = 1;
    }
  }

  const field = new Float32Array(grid.width * grid.height);

  for (let row = 0; row < grid.height; row++) {
    const fy = (row - y0) / step;
    const ly = Math.min(rows - 2, Math.max(0, Math.floor(fy)));
    const ty = fy - ly;

    for (let column = 0; column < grid.width; column++) {
      const fx = (column - x0) / step;
      const lx = Math.min(columns - 2, Math.max(0, Math.floor(fx)));
      const tx = fx - lx;
      const at = ly * columns + lx;
      const bottom = lattice[at] + (lattice[at + 1] - lattice[at]) * tx;
      const top = lattice[at + columns] + (lattice[at + columns + 1] - lattice[at + columns]) * tx;

      field[row * grid.width + column] = bottom + (top - bottom) * ty;
    }
  }
  kept.set(key, field);
  return field;
};

export const measureSignedDistance = (mask: Uint8Array, width: number, height: number): Float32Array => {
  const inside = measureChamfer(mask, width, height, 0);
  const outside = measureChamfer(mask, width, height, 1);

  return Float32Array.from(mask, (value, at) => (value ? inside[at] - 0.5 : 0.5 - outside[at]));
};

export const measureChamfer = (mask: Uint8Array, width: number, height: number, source: 0 | 1): Float32Array => {
  const distance = Float32Array.from(mask, (value) => (value === source ? 0 : 1e9));
  const relax = (at: number, other: number, step: number) => {
    if (distance[other] + step < distance[at]) {
      distance[at] = distance[other] + step;
    }
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * width + x;

      if (x > 0) {
        relax(at, at - 1, 1);
      }
      if (y > 0) {
        relax(at, at - width, 1);
        if (x > 0) {
          relax(at, at - width - 1, Math.SQRT2);
        }
        if (x < width - 1) {
          relax(at, at - width + 1, Math.SQRT2);
        }
      }
    }
  }
  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--) {
      const at = y * width + x;

      if (x < width - 1) {
        relax(at, at + 1, 1);
      }
      if (y < height - 1) {
        relax(at, at + width, 1);
        if (x < width - 1) {
          relax(at, at + width + 1, Math.SQRT2);
        }
        if (x > 0) {
          relax(at, at + width - 1, Math.SQRT2);
        }
      }
    }
  }
  return distance;
};

export const blurField = (field: Float32Array, width: number, height: number, radius: number): Float32Array => {
  let current = field;

  for (let pass = 0; pass < 2; pass++) {
    for (const isRows of [true, false]) {
      const next = new Float32Array(field.length);
      const lines = isRows ? height : width;
      const length = isRows ? width : height;
      const at = (line: number, index: number) => (isRows ? line * width + Math.min(length - 1, Math.max(0, index)) : Math.min(length - 1, Math.max(0, index)) * width + line);

      for (let line = 0; line < lines; line++) {
        let sum = 0;

        for (let index = -radius; index <= radius; index++) {
          sum += current[at(line, index)];
        }
        for (let index = 0; index < length; index++) {
          next[at(line, index)] = sum / (2 * radius + 1);
          sum += current[at(line, index + radius + 1)] - current[at(line, index - radius)];
        }
      }
      current = next;
    }
  }
  return current;
};
