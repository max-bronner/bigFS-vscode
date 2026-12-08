import { labelMask, type SurveyGround } from './surveyGround';

const BLOCK = 8;

const MIN_BLOCKS = 4;

const FAMILY_SHARE = 0.05;

const MATERIALS = /grass|dirt|rock|cliff|sand|snow|mud|stone|gravel|moss|concrete|conc|cobble|road|path|brick|ice|lava|ash|soil|forest|floor|type|wet|dark|dry|light/g;

export interface SurveyBiomes {
  families: string[];
  regions: number;
  medianCells: number;
  largestCells: number;
}

export const getTerrainFamily = (name: string): string =>
  name
    .toLowerCase()
    .replace(/\d+[a-z]?$/, '')
    .replace(/\d+/g, '')
    .replace(MATERIALS, '')
    .replace(/^_+|_+$/g, '') || name.toLowerCase();

export const measureBiomes = (ground: SurveyGround, cellClass: Int16Array, classNames: readonly string[]): SurveyBiomes => {
  const { columns, rows, inPlay } = ground;
  const familyNames: string[] = [];
  const familyOf = classNames.map((name) => {
    const family = getTerrainFamily(name);
    let index = familyNames.indexOf(family);

    if (index < 0) {
      index = familyNames.length;
      familyNames.push(family);
    }
    return index;
  });
  const blockColumns = Math.floor(columns / BLOCK);
  const blockRows = Math.floor(rows / BLOCK);
  const blocks = new Int16Array(blockColumns * blockRows).fill(-1);
  const totals = new Array<number>(familyNames.length).fill(0);
  let painted = 0;

  for (let by = 0; by < blockRows; by++) {
    for (let bx = 0; bx < blockColumns; bx++) {
      const votes = new Map<number, number>();

      for (let dy = 0; dy < BLOCK; dy++) {
        for (let dx = 0; dx < BLOCK; dx++) {
          const cell = (by * BLOCK + dy) * columns + bx * BLOCK + dx;
          const kind = cellClass[cell];

          if (inPlay[cell] && kind >= 0) {
            votes.set(familyOf[kind], (votes.get(familyOf[kind]) ?? 0) + 1);
          }
        }
      }
      const best = [...votes].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];

      if (best) {
        blocks[by * blockColumns + bx] = best[0];
        totals[best[0]]++;
        painted++;
      }
    }
  }
  const sizes: number[] = [];

  totals.forEach((total, family) => {
    if (!total) {
      return;
    }
    const mask = Uint8Array.from(blocks, (value) => (value === family ? 1 : 0));

    sizes.push(...labelMask(mask, blockColumns, blockRows).sizes.slice(1).filter((size) => size >= MIN_BLOCKS));
  });
  sizes.sort((a, b) => a - b);

  return {
    families: familyNames.filter((_, family) => painted && totals[family] >= FAMILY_SHARE * painted),
    regions: sizes.length,
    medianCells: sizes.length ? sizes[Math.floor(sizes.length / 2)] * BLOCK * BLOCK : 0,
    largestCells: sizes.length ? sizes[sizes.length - 1] * BLOCK * BLOCK : 0,
  };
};
