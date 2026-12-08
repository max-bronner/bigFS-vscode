import type { Random } from './noise';

export interface PoissonDisc {
  centre: readonly [number, number];
  radius: number;
  spacing: number;
  attempts?: number;
  maxPoints?: number;
}

const ATTEMPTS = 30;

export const MAX_POISSON_POINTS = 20000;

export const samplePoissonDisc = (disc: PoissonDisc, random: Random): [number, number][] => {
  const { centre, radius } = disc;
  const spacing = Math.max(disc.spacing, radius / 400, 1e-3);
  const attempts = Math.max(1, Math.min(disc.attempts ?? ATTEMPTS, 100));
  const maxPoints = Math.max(0, Math.min(disc.maxPoints ?? MAX_POISSON_POINTS, MAX_POISSON_POINTS));

  if (!(radius > 0) || !Number.isFinite(radius) || !maxPoints) {
    return [];
  }

  const cell = spacing / Math.SQRT2;
  const side = Math.ceil((radius * 2) / cell) + 1;
  const grid = new Int32Array(side * side).fill(-1);
  const left = centre[0] - radius;
  const bottom = centre[1] - radius;
  const points: [number, number][] = [];
  const active: number[] = [];
  const spacingSquared = spacing * spacing;
  const radiusSquared = radius * radius;

  const isInside = (x: number, y: number) => (x - centre[0]) ** 2 + (y - centre[1]) ** 2 <= radiusSquared;
  const isFree = (x: number, y: number) => {
    const column = Math.floor((x - left) / cell);
    const row = Math.floor((y - bottom) / cell);
    const lastRow = Math.min(row + 2, side - 1);
    const lastColumn = Math.min(column + 2, side - 1);

    for (let r = Math.max(row - 2, 0); r <= lastRow; r++) {
      for (let c = Math.max(column - 2, 0); c <= lastColumn; c++) {
        const other = grid[r * side + c];

        if (other >= 0) {
          const dx = points[other][0] - x;
          const dy = points[other][1] - y;

          if (dx * dx + dy * dy < spacingSquared) {
            return false;
          }
        }
      }
    }
    return true;
  };
  const add = (x: number, y: number) => {
    grid[Math.floor((y - bottom) / cell) * side + Math.floor((x - left) / cell)] = points.length;
    active.push(points.length);
    points.push([x, y]);
  };

  const angle = random.next() * Math.PI * 2;
  const distance = Math.sqrt(random.next()) * radius;

  add(centre[0] + Math.cos(angle) * distance, centre[1] + Math.sin(angle) * distance);

  while (active.length && points.length < maxPoints) {
    const at = Math.floor(random.next() * active.length);
    const [x, y] = points[active[at]];
    let isPlaced = false;

    for (let attempt = 0; attempt < attempts; attempt++) {
      const turn = random.next() * Math.PI * 2;
      const reach = spacing * Math.sqrt(1 + random.next() * 3);
      const nx = x + Math.cos(turn) * reach;
      const ny = y + Math.sin(turn) * reach;

      if (isInside(nx, ny) && isFree(nx, ny)) {
        add(nx, ny);
        isPlaced = true;
        break;
      }
    }
    if (!isPlaced) {
      active[at] = active[active.length - 1];
      active.pop();
    }
  }
  return points;
};
