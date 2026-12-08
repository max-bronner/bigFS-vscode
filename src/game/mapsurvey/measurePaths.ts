import { WADE_DEPTH } from '../../formats/map/mapGround';
import { getNeighbourSteps, type SurveyGround } from './surveyGround';

const STRAIGHT = 5;
const DIAGONAL = 7;

const UNITS_PER_WEIGHT = 2;

export const WALK_RADII = [700, 1000] as const;

const BASE_WALK = 800;
const ENTRANCE_BAND = 60;

const ENTRANCE_WIDTH = 60;

const BASE_SPACE_RADIUS = 400;

export interface StartPaths {
  nearestOpponent?: number;
  nearestExpansion?: number;
  nearestFord?: number;
  nearestWood?: number;
  woodByWalk: number[];
  baseSpace: number;
  entrances: number;
  openingWidth: number;
}

export interface SurveyPaths {
  perStart: StartPaths[];
  opponentFairness?: number;
  expansionFairness?: number;
  fordFairness?: number;
  woodFairness?: number;
}

export interface PathTargets {
  trees: readonly (readonly [number, number])[];
  expansions: readonly (readonly [number, number])[];
}

export const measureWalkField = (ground: Pick<SurveyGround, 'columns' | 'reached'>, from: number): Float32Array => {
  const { columns, reached } = ground;
  const count = reached.length;
  const weights = new Int32Array(count).fill(-1);
  const field = new Float32Array(count).fill(Infinity);

  if (from < 0 || from >= count || !reached[from]) {
    return field;
  }
  const steps = getNeighbourSteps(columns);
  const buckets: number[][] = Array.from({ length: DIAGONAL + 1 }, () => []);
  let pending = 1;

  weights[from] = 0;
  buckets[0].push(from);
  for (let current = 0; pending > 0; current++) {
    const bucket = buckets[current % buckets.length];

    while (bucket.length) {
      const cell = bucket.pop()!;

      pending--;
      if (weights[cell] !== current || field[cell] !== Infinity) {
        continue;
      }
      field[cell] = current * UNITS_PER_WEIGHT;
      const x = cell % columns;

      steps.forEach((step, index) => {
        const next = cell + step;

        if (next < 0 || next >= count || Math.abs((next % columns) - x) > 1 || !reached[next] || field[next] !== Infinity) {
          return;
        }
        const total = current + (index === 0 || index === 2 || index === 5 || index === 7 ? DIAGONAL : STRAIGHT);

        if (weights[next] < 0 || total < weights[next]) {
          weights[next] = total;
          buckets[total % buckets.length].push(next);
          pending++;
        }
      });
    }
  }
  return field;
};

const measureEntrances = (ground: SurveyGround, field: Float32Array): { entrances: number; openingWidth: number } => {
  const { columns, rows } = ground;
  const count = field.length;
  const steps = getNeighbourSteps(columns);
  const isBand = (cell: number) => field[cell] > BASE_WALK && field[cell] <= BASE_WALK + ENTRANCE_BAND;
  const seen = new Uint8Array(count);
  const queue = new Int32Array(count);
  const bandCells = ENTRANCE_BAND / 10;
  let entrances = 0;
  let openingWidth = 0;

  for (let seed = 0; seed < count; seed++) {
    if (seen[seed] || !isBand(seed)) {
      continue;
    }
    let head = 0;
    let tail = 0;
    let leadsOn = false;

    seen[seed] = 1;
    queue[tail++] = seed;
    while (head < tail) {
      const cell = queue[head++];
      const x = cell % columns;

      for (const step of steps) {
        const next = cell + step;

        if (next < 0 || next >= count || Math.abs((next % columns) - x) > 1 || Math.floor(next / columns) >= rows) {
          continue;
        }
        if (field[next] > BASE_WALK + ENTRANCE_BAND && Number.isFinite(field[next])) {
          leadsOn = true;
        } else if (!seen[next] && isBand(next)) {
          seen[next] = 1;
          queue[tail++] = next;
        }
      }
    }
    const width = (tail / bandCells) * 10;

    if (leadsOn && width >= ENTRANCE_WIDTH) {
      entrances++;
      openingWidth += width;
    }
  }
  return { entrances, openingWidth: Math.round(openingWidth) };
};

const getEvenness = (values: readonly (number | undefined)[]): number | undefined => {
  if (values.length < 2 || values.some((value) => value === undefined || !Number.isFinite(value))) {
    return undefined;
  }
  const numbers = values as number[];
  const most = Math.max(...numbers);

  return most > 0 ? Math.round((Math.min(...numbers) / most) * 1000) / 1000 : 1;
};

const getNearest = (field: Float32Array, cells: readonly number[]): number | undefined => {
  let nearest = Infinity;

  for (const cell of cells) {
    if (cell >= 0 && field[cell] < nearest) {
      nearest = field[cell];
    }
  }
  return Number.isFinite(nearest) ? Math.round(nearest) : undefined;
};

const toWalkCell = (ground: SurveyGround, [x, y]: readonly [number, number]): number => {
  const cell = ground.getCell(x, y);

  if (cell < 0 || ground.reached[cell]) {
    return cell;
  }
  const column = cell % ground.columns;
  const row = (cell - column) / ground.columns;

  for (let ring = 1; ring <= 2; ring++) {
    for (let dy = -ring; dy <= ring; dy++) {
      for (let dx = -ring; dx <= ring; dx++) {
        const next = (row + dy) * ground.columns + column + dx;

        if (column + dx >= 0 && column + dx < ground.columns && row + dy >= 0 && row + dy < ground.rows && ground.reached[next]) {
          return next;
        }
      }
    }
  }
  return -1;
};

export const measurePaths = (ground: SurveyGround, targets: PathTargets): SurveyPaths => {
  const { startCells, reached, depth, columns } = ground;
  const fords: number[] = [];

  for (let cell = 0; cell < reached.length; cell++) {
    if (reached[cell] && depth[cell] > 0 && depth[cell] <= WADE_DEPTH) {
      fords.push(cell);
    }
  }
  const trees = targets.trees.map((point) => toWalkCell(ground, point));
  const expansions = targets.expansions.map((point) => toWalkCell(ground, point));
  const radius = BASE_SPACE_RADIUS / 10;
  const perStart = startCells.map((start, index): StartPaths => {
    const field = measureWalkField(ground, start);
    const others = startCells.filter((_, other) => other !== index);
    let near = 0;
    let space = 0;

    if (start >= 0) {
      const x0 = start % columns;
      const y0 = (start - x0) / columns;

      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const x = x0 + dx;
          const y = y0 + dy;

          if (dx * dx + dy * dy <= radius * radius && x >= 0 && y >= 0 && x < columns && y < ground.rows && ground.inPlay[y * columns + x]) {
            near++;
            space += Number.isFinite(field[y * columns + x]) ? 1 : 0;
          }
        }
      }
    }
    return {
      nearestOpponent: getNearest(field, others),
      nearestExpansion: getNearest(field, expansions),
      nearestFord: getNearest(field, fords),
      nearestWood: getNearest(field, trees),
      woodByWalk: WALK_RADII.map((walk) => trees.filter((cell) => cell >= 0 && field[cell] <= walk).length),
      baseSpace: near ? Math.round((space / near) * 1000) / 1000 : 0,
      ...measureEntrances(ground, field),
    };
  });

  return {
    perStart,
    opponentFairness: getEvenness(perStart.map((paths) => paths.nearestOpponent)),
    expansionFairness: targets.expansions.length ? getEvenness(perStart.map((paths) => paths.nearestExpansion)) : undefined,
    fordFairness: fords.length ? getEvenness(perStart.map((paths) => paths.nearestFord)) : undefined,
    woodFairness: targets.trees.length ? getEvenness(perStart.map((paths) => paths.woodByWalk[1])) : undefined,
  };
};
