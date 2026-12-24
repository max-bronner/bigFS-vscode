import { sweepChamfer } from './sweepChamfer';
import { CELL_SIZE } from '../../formats/map/mapGround';
import { MAX_WATER_POINTS } from '../../formats/map/mapWaterEdit';
import type { WorldPoint } from './layoutAnchors';

export const measureMaskDistance = (sources: Uint8Array, width: number, height: number): Float32Array =>
  sweepChamfer(Float32Array.from(sources, (inside) => (inside ? 0 : Infinity)), width, height, 1.4);

export const getLoopArea = (loop: readonly [number, number][]): number => {
  let area = 0;

  for (let at = 0, back = loop.length - 1; at < loop.length; back = at++) {
    area += loop[back][0] * loop[at][1] - loop[at][0] * loop[back][1];
  }
  return area / 2;
};

const cutCorners = (loop: readonly [number, number][]): [number, number][] =>
  loop.flatMap(([ax, ay], at): [number, number][] => {
    const [bx, by] = loop[(at + 1) % loop.length];

    return [
      [ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25],
      [ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75],
    ];
  });

const thinLoop = (loop: readonly [number, number][], tolerance: number): [number, number][] => {
  if (loop.length < 4) {
    return [...loop];
  }

  const keep = new Uint8Array(loop.length);
  const far = loop.reduce((best, point, at) => (Math.hypot(point[0] - loop[0][0], point[1] - loop[0][1]) > Math.hypot(loop[best][0] - loop[0][0], loop[best][1] - loop[0][1]) ? at : best), 0);
  const stack: [number, number][] = [
    [0, far],
    [far, loop.length],
  ];

  keep[0] = 1;
  keep[far] = 1;
  while (stack.length) {
    const [from, to] = stack.pop()!;
    const [ax, ay] = loop[from];
    const [bx, by] = loop[to % loop.length];
    const length = Math.hypot(bx - ax, by - ay) || 1;
    let worst = -1;
    let worstDistance = tolerance;

    for (let at = from + 1; at < to; at++) {
      const distance = Math.abs((bx - ax) * (ay - loop[at][1]) - (ax - loop[at][0]) * (by - ay)) / length;

      if (distance > worstDistance) {
        worst = at;
        worstDistance = distance;
      }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([from, worst], [worst, to]);
    }
  }
  return loop.filter((_, at) => keep[at]);
};

const SHORE_BLUR = 2;

const BEACH_WIDTH = 5;

const OUTLINE_LEVEL = -0.7;

const blurField = (field: Float32Array, width: number, height: number, radius: number): Float32Array => {
  const across = new Float32Array(field.length);
  const down = new Float32Array(field.length);
  const span = 2 * radius + 1;

  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      let sum = 0;

      for (let dx = -radius; dx <= radius; dx++) {
        sum += field[row * width + Math.min(width - 1, Math.max(0, column + dx))];
      }
      across[row * width + column] = sum / span;
    }
  }
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      let sum = 0;

      for (let dy = -radius; dy <= radius; dy++) {
        sum += across[Math.min(height - 1, Math.max(0, row + dy)) * width + column];
      }
      down[row * width + column] = sum / span;
    }
  }
  return down;
};

export const measureShoreField = (wet: Uint8Array, width: number, height: number): Float32Array => {
  const toDry = measureMaskDistance(Uint8Array.from(wet, (inside) => 1 - inside), width, height);
  const toWet = measureMaskDistance(wet, width, height);
  let field: Float32Array = Float32Array.from(wet, (inside, at) => (inside ? toDry[at] - 0.5 : 0.5 - Math.min(toWet[at], 2 * BEACH_WIDTH)));

  for (let pass = 0; pass < 2; pass++) {
    field = blurField(field, width, height, SHORE_BLUR);
  }
  return field;
};

export const traceContours = (field: Float32Array, width: number, height: number, level: number): [number, number][][] => {
  const stride = width + 2;
  const valueAt = (x: number, y: number) => (x >= 1 && y >= 1 && x <= width && y <= height ? field[(y - 1) * width + (x - 1)] : level - 1);
  const next = new Map<number, number>();
  const points = new Map<number, [number, number]>();

  for (let y = 0; y <= height; y++) {
    for (let x = 0; x <= width; x++) {
      const isHigh = valueAt(x, y) > level;

      if (valueAt(x + 1, y) > level === isHigh && valueAt(x + 1, y + 1) > level === isHigh && valueAt(x, y + 1) > level === isHigh) {
        continue;
      }

      const corners: [number, number][] = [
        [x, y],
        [x + 1, y],
        [x + 1, y + 1],
        [x, y + 1],
      ];
      const values = corners.map(([cx, cy]) => valueAt(cx, cy));
      const edges = [2 * (y * stride + x), 2 * (y * stride + x + 1) + 1, 2 * ((y + 1) * stride + x), 2 * (y * stride + x) + 1];
      const crossings: { edge: number; exits: boolean }[] = [];

      for (let side = 0; side < 4; side++) {
        const from = values[side];
        const to = values[(side + 1) % 4];

        if (from > level !== to > level) {
          const share = Math.min(1, Math.max(0, (level - from) / (to - from)));
          const [ax, ay] = corners[side];
          const [bx, by] = corners[(side + 1) % 4];

          points.set(edges[side], [ax + (bx - ax) * share - 1, ay + (by - ay) * share - 1]);
          crossings.push({ edge: edges[side], exits: from > level });
        }
      }

      const joinsHigh = crossings.length === 4 && values.reduce((sum, value) => sum + value, 0) / 4 > level;

      crossings.forEach((crossing, at) => {
        if (crossing.exits) {
          next.set(crossing.edge, crossings[(at + (joinsHigh ? 1 : crossings.length - 1)) % crossings.length].edge);
        }
      });
    }
  }

  const loops: [number, number][][] = [];

  for (const start of next.keys()) {
    const loop: [number, number][] = [];
    let edge: number | undefined = start;

    while (edge !== undefined && points.has(edge)) {
      loop.push(points.get(edge)!);
      points.delete(edge);
      edge = next.get(edge);
    }
    if (loop.length) {
      loops.push(loop);
    }
  }
  return loops;
};

export const outlineShores = (field: Float32Array, grid: { width: number; height: number; border: number }, minSamples = 16): WorldPoint[][] =>
  traceContours(field, grid.width, grid.height, OUTLINE_LEVEL)
    .filter((loop) => getLoopArea(loop) >= minSamples)
    .map((loop) => {
      const smooth = cutCorners(loop);
      let tolerance = 0.05;
      let thin = thinLoop(smooth, tolerance);

      while (thin.length > MAX_WATER_POINTS) {
        tolerance *= 2;
        thin = thinLoop(smooth, tolerance);
      }
      return thin.map(([x, y]): WorldPoint => [Math.round((x - grid.border) * CELL_SIZE * 10) / 10, Math.round((y - grid.border) * CELL_SIZE * 10) / 10]);
    });

const WAVE_LENGTH: [number, number] = [150, 520];
const WAVE_GAP = 40;
const WAVE_OFFSHORE = 45;
const WAVE_SAG = 38;
const SHORE_STEP = 10;

export const layShoreWaves = (outline: readonly WorldPoint[], size: [number, number], inset = 60): [WorldPoint, WorldPoint][] => {
  const shore = outline.flatMap(([ax, ay], at): WorldPoint[] => {
    const [bx, by] = outline[(at + 1) % outline.length];
    const steps = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / SHORE_STEP));

    return Array.from({ length: steps }, (_, step): WorldPoint => [ax + ((bx - ax) * step) / steps, ay + ((by - ay) * step) / steps]);
  });
  const isInside = ([x, y]: WorldPoint) => x > inset && y > inset && x < size[0] - inset && y < size[1] - inset;
  const lines: [WorldPoint, WorldPoint][] = [];

  for (let from = 0; from < shore.length; from++) {
    if (!isInside(shore[from])) {
      continue;
    }
    const [ax, ay] = shore[from];
    let last = from;

    for (let to = from + 1; to < shore.length && isInside(shore[to]); to++) {
      const [bx, by] = shore[to];
      const length = Math.hypot(bx - ax, by - ay);

      if (length > WAVE_LENGTH[1]) {
        break;
      }
      const sag = shore.slice(from, to).reduce((most, [x, y]) => Math.max(most, Math.abs((x - ax) * (by - ay) - (y - ay) * (bx - ax)) / Math.max(1, length)), 0);

      if (sag > WAVE_SAG) {
        break;
      }
      last = to;
    }
    const [bx, by] = shore[last];
    const length = Math.hypot(bx - ax, by - ay);

    if (length < WAVE_LENGTH[0]) {
      continue;
    }
    const [ox, oy] = [((by - ay) / length) * WAVE_OFFSHORE, ((ax - bx) / length) * WAVE_OFFSHORE];

    lines.push([
      [Math.round(ax + ox), Math.round(ay + oy)],
      [Math.round(bx + ox), Math.round(by + oy)],
    ]);
    from = last + WAVE_GAP / SHORE_STEP;
  }
  return lines;
};
