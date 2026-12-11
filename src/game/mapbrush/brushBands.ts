import { getFractalNoise } from '../mapgen/noise';
import { RAGGED_REACH } from './mapBrush';
import type { BrushBands } from './mapBrush';

const RAGGED_SCALE = 5;

export const findBand = (bands: Pick<BrushBands, 'edges' | 'ragged'>, share: number, x: number, y: number, seed: number): number => {
  let pushed = share;

  if (bands.ragged > 0) {
    const swing = Math.min(Math.max((getFractalNoise(x, y, RAGGED_SCALE, seed ^ 0xba4d) - 0.5) * 4, -1), 1);

    pushed += swing * (bands.ragged / 100) * RAGGED_REACH;
  }

  const band = bands.edges.findIndex((edge) => pushed < edge);

  return band < 0 ? bands.edges.length - 1 : band;
};
