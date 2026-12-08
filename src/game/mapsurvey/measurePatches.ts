import type { SurveyGround } from './surveyGround';

const SPECKLE = 5;

export const PATCH_BINS: readonly number[] = [1, SPECKLE, 17, 65, 257, 1025];

export interface SurveyPatches {
  per1000: number;
  speckle: number;
  medianCells: number;
  cellMedianCells: number;
  bins: number[];
}

export const measurePatches = (ground: Pick<SurveyGround, 'columns' | 'rows' | 'inPlay'>, cellClass: Int16Array, isLeftOut: (kind: number) => boolean): SurveyPatches => {
  const { columns, rows, inPlay } = ground;
  const isCounted = (cell: number) => inPlay[cell] === 1 && cellClass[cell] >= 0 && !isLeftOut(cellClass[cell]);
  const seen = new Uint8Array(columns * rows);
  const queue = new Int32Array(columns * rows);
  const sizes: number[] = [];

  for (let first = 0; first < seen.length; first++) {
    if (seen[first] || !isCounted(first)) {
      continue;
    }
    const kind = cellClass[first];
    let head = 0;
    let tail = 0;

    seen[first] = 1;
    queue[tail++] = first;
    while (head < tail) {
      const cell = queue[head++];
      const x = cell % columns;

      for (const next of [x > 0 ? cell - 1 : -1, x < columns - 1 ? cell + 1 : -1, cell - columns, cell + columns]) {
        if (next >= 0 && next < seen.length && !seen[next] && cellClass[next] === kind && isCounted(next)) {
          seen[next] = 1;
          queue[tail++] = next;
        }
      }
    }
    sizes.push(tail);
  }
  sizes.sort((a, b) => a - b);
  const cells = sizes.reduce((sum, size) => sum + size, 0);
  const bins = PATCH_BINS.map(() => 0);
  let cellMedianCells = 0;
  let passed = 0;

  for (const size of sizes) {
    bins[PATCH_BINS.filter((least) => size >= least).length - 1] += size;
    passed += size;
    if (!cellMedianCells && passed * 2 >= cells) {
      cellMedianCells = size;
    }
  }
  const whole = sizes.filter((size) => size >= SPECKLE);
  const round = (value: number) => Math.round(value * 1000) / 1000;

  return {
    per1000: round((sizes.length / Math.max(1, cells)) * 1000),
    speckle: round(bins[0] / Math.max(1, cells)),
    medianCells: whole.length ? whole[Math.floor(whole.length / 2)] : 0,
    cellMedianCells,
    bins: bins.map((total) => round(total / Math.max(1, cells))),
  };
};
