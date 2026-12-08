import { labelMask, type SurveyGround } from './surveyGround';
import type { SurveyLayer } from './measureTerraces';

export type SurveyRimStyle = 'cliff' | 'bank' | 'stepped' | 'slopeBand';

export const SURVEY_RIM_STYLES: readonly SurveyRimStyle[] = ['cliff', 'bank', 'stepped', 'slopeBand'];

const STEEP_SLOPE = 0.12;
const WALKABLE_SLOPE = 0.6;

const CLIFF_SLOPE = 0.98;

const LAYER_REACH = 8;

const MOUNTAIN_RISE = 15;

const STEPPED_SHARE = 0.1;

const SLOPE_BAND_LENGTH = 500;

export interface SurveyRims {
  lengths: Record<SurveyRimStyle, number>;
  styles: number;
  dominantShare: number;
}

export const measureRims = (ground: SurveyGround, layers: readonly SurveyLayer[]): SurveyRims => {
  const lengths: Record<SurveyRimStyle, number> = { cliff: 0, bank: 0, stepped: 0, slopeBand: 0 };

  if (layers.length < 2) {
    return { lengths, styles: 0, dominantShare: 0 };
  }
  const { columns, rows, inPlay, slope, cellHeight, reached, impassable } = ground;
  const count = inPlay.length;
  const low = layers[0].height - LAYER_REACH;
  const top = layers[layers.length - 1].height;
  const layerOf = (cell: number) => layers.findIndex((layer) => Math.abs(layer.height - cellHeight[cell]) <= LAYER_REACH);
  const layerAt = new Int8Array(count).fill(-1);
  const kind = new Uint8Array(count);

  for (let cell = 0; cell < count; cell++) {
    if (!inPlay[cell] || cellHeight[cell] < low || cellHeight[cell] > top + MOUNTAIN_RISE) {
      continue;
    }
    if (slope[cell] < STEEP_SLOPE) {
      layerAt[cell] = layerOf(cell);
      if (layerAt[cell] < 0 && cellHeight[cell] < top) {
        kind[cell] = 3;
      }
    } else {
      kind[cell] = reached[cell] && !impassable[cell] && slope[cell] < WALKABLE_SLOPE ? 1 : 2;
    }
  }
  const walkable = Uint8Array.from(kind, (value) => (value === 1 ? 1 : 0));
  const blocked = Uint8Array.from(kind, (value) => (value >= 2 ? 1 : 0));

  for (const [mask, isWalkable] of [
    [walkable, true],
    [blocked, false],
  ] as const) {
    const { labels, sizes } = labelMask(mask, columns, rows);
    const runs = sizes.map(() => ({ layers: new Set<number>(), high: -1, edge: new Set<number>(), cliffs: 0, steep: 0, ledges: 0 }));

    for (let cell = 0; cell < count; cell++) {
      const label = labels[cell];

      if (!label) {
        continue;
      }
      const run = runs[label];

      run.ledges += kind[cell] === 3 ? 1 : 0;
      if (kind[cell] !== 3) {
        run.steep++;
        run.cliffs += slope[cell] > CLIFF_SLOPE ? 1 : 0;
      }
      const x = cell % columns;

      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const next = cell + dy * columns + dx;

          if (nx >= 0 && nx < columns && next >= 0 && next < count && layerAt[next] >= 0) {
            run.layers.add(layerAt[next]);
          }
        }
      }
    }
    runs.forEach((run) => (run.high = run.layers.size >= 2 ? Math.max(...run.layers) : -1));
    for (let cell = 0; cell < count; cell++) {
      const run = runs[labels[cell]];

      if (!labels[cell] || run.high < 0) {
        continue;
      }
      const x = cell % columns;

      for (let dy = -1; dy <= 1 && !run.edge.has(cell); dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const next = cell + dy * columns + dx;

          if (x + dx >= 0 && x + dx < columns && next >= 0 && next < count && layerAt[next] === run.high) {
            run.edge.add(cell);
            break;
          }
        }
      }
    }
    for (const run of runs) {
      if (run.high < 0) {
        continue;
      }
      const length = run.edge.size * 10;

      if (isWalkable) {
        lengths.slopeBand += length >= SLOPE_BAND_LENGTH ? length : 0;
      } else if (run.ledges >= STEPPED_SHARE * (run.ledges + run.steep)) {
        lengths.stepped += length;
      } else {
        lengths[run.cliffs * 2 >= run.steep ? 'cliff' : 'bank'] += length;
      }
    }
  }
  const total = SURVEY_RIM_STYLES.reduce((sum, style) => sum + lengths[style], 0);

  return {
    lengths,
    styles: total ? SURVEY_RIM_STYLES.filter((style) => lengths[style] >= 0.1 * total).length : 0,
    dominantShare: total ? Math.round((Math.max(...SURVEY_RIM_STYLES.map((style) => lengths[style])) / total) * 1000) / 1000 : 0,
  };
};
