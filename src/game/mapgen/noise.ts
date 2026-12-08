export interface Random {
  nextUint32(): number;
  next(): number;
}

export const hashPoint = (x: number, y: number, seed: number): number => {
  let hash = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);

  hash = Math.imul(hash ^ (hash >>> 15), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return (hash ^ (hash >>> 16)) >>> 0;
};

export const getValueNoise = (x: number, y: number, scale: number, seed: number): number => {
  const fx = x / Math.max(scale, 1e-6);
  const fy = y / Math.max(scale, 1e-6);
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = fx - ix;
  const ty = fy - iy;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const at = (column: number, row: number) => hashPoint(column, row, seed) / 0x100000000;
  const bottom = at(ix, iy) * (1 - sx) + at(ix + 1, iy) * sx;
  const top = at(ix, iy + 1) * (1 - sx) + at(ix + 1, iy + 1) * sx;

  return bottom * (1 - sy) + top * sy;
};

export const getFractalNoise = (x: number, y: number, scale: number, seed: number, octaves = 3): number => {
  let total = 0;
  let weight = 1;
  let weights = 0;

  for (let octave = 0; octave < Math.max(1, Math.min(octaves, 8)); octave++) {
    total += getValueNoise(x, y, scale / 2 ** octave, seed + octave * 1013) * weight;
    weights += weight;
    weight /= 2;
  }
  return total / weights;
};

const MULTIPLIER_HIGH = 0x5851f42d;
const MULTIPLIER_LOW = 0x4c957f2d;

export const createRandom = (seed: number, stream = 0x54): Random => {
  const incrementHigh = (stream >>> 31) >>> 0;
  const incrementLow = ((stream << 1) | 1) >>> 0;
  let high = 0;
  let low = 0;

  const step = () => {
    const a0 = low & 0xffff;
    const a1 = low >>> 16;
    const b0 = MULTIPLIER_LOW & 0xffff;
    const b1 = MULTIPLIER_LOW >>> 16;
    const p00 = a0 * b0;
    const p01 = a0 * b1;
    const p10 = a1 * b0;
    const middle = (p00 >>> 16) + (p01 & 0xffff) + (p10 & 0xffff);
    const productLow = (((middle & 0xffff) << 16) | (p00 & 0xffff)) >>> 0;
    const carry = a1 * b1 + Math.floor(p01 / 0x10000) + Math.floor(p10 / 0x10000) + Math.floor(middle / 0x10000);
    const productHigh = (carry + Math.imul(low, MULTIPLIER_HIGH) + Math.imul(high, MULTIPLIER_LOW)) >>> 0;
    const sumLow = productLow + incrementLow;

    low = sumLow >>> 0;
    high = (productHigh + incrementHigh + (sumLow > 0xffffffff ? 1 : 0)) >>> 0;
  };

  const nextUint32 = (): number => {
    const oldHigh = high;
    const oldLow = low;

    step();

    const xorHigh = oldHigh ^ (oldHigh >>> 18);
    const xorLow = oldLow ^ ((oldLow >>> 18) | (oldHigh << 14));
    const xorShifted = ((xorLow >>> 27) | (xorHigh << 5)) >>> 0;
    const rotation = oldHigh >>> 27;

    return ((xorShifted >>> rotation) | (xorShifted << (-rotation & 31))) >>> 0;
  };

  const start = Math.floor(Math.abs(seed)) % 2 ** 53;
  const startLow = start % 0x100000000;

  step();

  const sumLow = low + startLow;

  low = sumLow >>> 0;
  high = (high + Math.floor(start / 0x100000000) + (sumLow > 0xffffffff ? 1 : 0)) >>> 0;
  step();
  return { nextUint32, next: () => nextUint32() / 0x100000000 };
};

export const smoothstep = (edge0: number, edge1: number, value: number): number => {
  const t = Math.min(Math.max((value - edge0) / (edge1 - edge0), 0), 1);

  return t * t * (3 - 2 * t);
};
