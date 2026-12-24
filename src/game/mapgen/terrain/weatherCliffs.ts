import { createRandom, getFractalNoise, getValueNoise, smoothstep } from '../noise';

const FACE_SLOPE = 0.98;
const END_SLOPE = 0.5;

const REACH = 140;
const LEAST_DROP = 28;

const BEND_SLOPES: [number, number] = [0.4, 0.8];

const BENDS: readonly (readonly [number, number])[] = [
  [95, 24],
  [38, 11],
];

const BEND_TWIST = 0.45;

const SPACING = 130;
const WORN_CHANCE = 0.6;

const GULLY_SHARE = 0.55;

const GULLY_WIDTHS: [number, number] = [18, 34];
const GULLY_CUTS: [number, number] = [28, 70];
const FALL_WIDTHS: [number, number] = [45, 100];
const FALL_CUTS: [number, number] = [18, 50];
const FALL_SPILLS: [number, number] = [25, 65];

const RUBBLE = 9;
const RUBBLE_SCALE = 24;

export interface WeatheringInput {
  width: number;
  height: number;
  cellSize: number;
  isKept: (at: number) => boolean;
  isUnbent?: (at: number) => boolean;
  seed: number;
}

export const weatherCliffs = (heights: Float32Array, { width, height, cellSize, isKept, isUnbent = isKept, seed }: WeatheringInput): Uint8Array => {
  const random = createRandom(seed, 0x3ea7);
  const worn = bendCliffs(heights, { width, height, cellSize, isKept: isUnbent, seed });
  const before = heights.slice();
  const read = (column: number, row: number) => before[Math.min(height - 1, Math.max(0, Math.round(row))) * width + Math.min(width - 1, Math.max(0, Math.round(column)))];
  const gradientAt = (column: number, row: number, span = 1): [number, number] => [
    (read(column + span, row) - read(column - span, row)) / (2 * span * cellSize),
    (read(column, row + span) - read(column, row - span)) / (2 * span * cellSize),
  ];
  const slopeAt = (column: number, row: number) => Math.hypot(...gradientAt(column, row));
  const within = ([least, most]: [number, number]) => least + (most - least) * random.next();
  const faces: number[] = [];

  for (let row = 1; row < height - 1; row++) {
    for (let column = 1; column < width - 1; column++) {
      if (slopeAt(column, row) >= FACE_SLOPE && !isKept(row * width + column)) {
        faces.push(row * width + column);
      }
    }
  }
  for (let at = faces.length - 1; at > 0; at--) {
    const other = Math.floor(random.next() * (at + 1));

    [faces[at], faces[other]] = [faces[other], faces[at]];
  }
  const sites: [number, number][] = [];
  const spacing = SPACING / cellSize;

  for (const at of faces) {
    const [column, row] = [at % width, Math.floor(at / width)];

    if (sites.some(([x, y]) => Math.hypot(x - column, y - row) < spacing)) {
      continue;
    }
    sites.push([column, row]);
    const [dx, dy] = gradientAt(column, row, 3);
    const length = Math.hypot(dx, dy);

    if (random.next() >= WORN_CHANCE || !length) {
      continue;
    }
    const down: [number, number] = [-dx / length, -dy / length];
    const findEnd = (way: 1 | -1) => {
      let steps = 1;

      while (steps < REACH / cellSize && slopeAt(column + down[0] * way * steps, row + down[1] * way * steps) >= END_SLOPE) {
        steps++;
      }
      return steps;
    };
    const [toTop, toFoot] = [findEnd(-1), findEnd(1)];
    const top = read(column - down[0] * toTop, row - down[1] * toTop);
    const foot = read(column + down[0] * toFoot, row + down[1] * toFoot);

    if (top - foot < LEAST_DROP) {
      continue;
    }
    const isGully = random.next() < GULLY_SHARE;
    const half = within(isGully ? GULLY_WIDTHS : FALL_WIDTHS) / cellSize;
    const back = toTop + within(isGully ? GULLY_CUTS : FALL_CUTS) / cellSize;
    const out = toFoot + (isGully ? 0 : within(FALL_SPILLS) / cellSize);
    const span = Math.ceil(Math.max(back, out, half));

    for (let y = Math.max(0, row - span); y <= Math.min(height - 1, row + span); y++) {
      for (let x = Math.max(0, column - span); x <= Math.min(width - 1, column + span); x++) {
        const index = y * width + x;
        const along = (x - column) * down[0] + (y - row) * down[1];
        const across = Math.abs((y - row) * down[0] - (x - column) * down[1]);

        if (along < -back || along > out || isKept(index)) {
          continue;
        }
        const reach = half * (0.75 + getValueNoise(x * cellSize, y * cellSize, RUBBLE_SCALE * 2, seed ^ 0x51de) * 0.5) * (isGully ? 1.25 - (0.5 * (along + back)) / (back + out) : 1);
        const share = 1 - across / reach;

        if (share <= 0) {
          continue;
        }
        const fall = (along + back) / (back + out);
        const slope = top + (foot - top) * (isGully ? fall : 1 - (1 - fall) ** 1.4);
        const current = heights[index];

        if (isGully) {
          heights[index] = current + (Math.min(current, slope) - current) * Math.min(1, share * 1.6);
        } else {
          const weight = smoothstep(0, 0.6, share);
          const rubble = (getValueNoise(x * cellSize, y * cellSize, RUBBLE_SCALE, seed ^ 0x2bb1) - 0.5) * 2 * RUBBLE * Math.sin(Math.PI * fall);

          heights[index] = current + (slope + rubble - current) * weight;
        }
        if (slopeAt(x, y) >= FACE_SLOPE) {
          worn[index] = 1;
        }
      }
    }
  }
  return worn;
};

const bendCliffs = (heights: Float32Array, { width, height, cellSize, isKept, seed }: WeatheringInput): Uint8Array => {
  const before = heights.slice();
  const bent = new Uint8Array(heights.length);
  const read = (column: number, row: number) => before[Math.min(height - 1, Math.max(0, row)) * width + Math.min(width - 1, Math.max(0, column))];
  const readBetween = (column: number, row: number) => {
    const [left, low] = [Math.floor(column), Math.floor(row)];
    const [x, y] = [column - left, row - low];

    return (read(left, low) * (1 - x) + read(left + 1, low) * x) * (1 - y) + (read(left, low + 1) * (1 - x) + read(left + 1, low + 1) * x) * y;
  };

  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const at = row * width + column;
      const dx = (read(column + 3, row) - read(column - 3, row)) / (6 * cellSize);
      const dy = (read(column, row + 3) - read(column, row - 3)) / (6 * cellSize);
      const slope = Math.hypot(dx, dy);

      if (slope <= BEND_SLOPES[0] || isKept(at)) {
        continue;
      }
      const [x, y] = [column * cellSize + before[at] * BEND_TWIST, row * cellSize - before[at] * BEND_TWIST];
      const out = BENDS.reduce((sum, [scale, reach], index) => sum + Math.max(-1, Math.min(1, (getFractalNoise(x, y, scale, seed ^ (0xbe4d + index), 2) - 0.5) * 3)) * reach, 0);
      const steps = (out * smoothstep(BEND_SLOPES[0], BEND_SLOPES[1], slope)) / (slope * cellSize);

      heights[at] = readBetween(column + dx * steps, row + dy * steps);
      if (Math.hypot(read(column + 1, row) - read(column - 1, row), read(column, row + 1) - read(column, row - 1)) / (2 * cellSize) >= FACE_SLOPE && slope >= BEND_SLOPES[1]) {
        bent[at] = 1;
      }
    }
  }
  return bent;
};
