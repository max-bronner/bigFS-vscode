import type { EdgeMode, Plane } from './resampleLanczos';

const LOBE_LIMIT = 0.25 - 1 / 16;

const reach = (at: number, size: number, edge: EdgeMode) =>
  edge === 'wrap' ? (at + size) % size : Math.min(size - 1, Math.max(0, at));

const clampUnit = (value: number) => Math.min(1, Math.max(0, value));

export const sharpenRcas = (planes: readonly Plane[], sharpness: number, edge: EdgeMode): Plane[] => {
  const { width, height } = planes[0];
  const amount = 2 ** -Math.max(0, sharpness);
  const sources = planes.map(({ data }) => data.map(clampUnit));
  const results = planes.map(() => new Float32Array(width * height));

  for (let y = 0; y < height; y++) {
    const above = reach(y - 1, height, edge) * width;
    const row = y * width;
    const below = reach(y + 1, height, edge) * width;

    for (let x = 0; x < width; x++) {
      const left = row + reach(x - 1, width, edge);
      const right = row + reach(x + 1, width, edge);
      const centre = row + x;
      let lobe = -Infinity;

      for (const source of sources) {
        const north = source[above + x];
        const south = source[below + x];
        const west = source[left];
        const east = source[right];
        const middle = source[centre];
        const ringMin = Math.min(north, south, west, east);
        const ringMax = Math.max(north, south, west, east);
        const towardsZero = ringMax > 0 ? -Math.min(ringMin, middle) / (4 * ringMax) : -Infinity;
        const towardsOne = ringMin < 1 ? (1 - Math.max(ringMax, middle)) / (4 * ringMin - 4) : -Infinity;

        lobe = Math.max(lobe, towardsZero, towardsOne);
      }
      lobe = Math.max(-LOBE_LIMIT, Math.min(lobe, 0)) * amount;

      const divisor = 4 * lobe + 1;

      for (const [channel, source] of sources.entries()) {
        const ring = source[above + x] + source[below + x] + source[left] + source[right];

        results[channel][centre] = (lobe * ring + source[centre]) / divisor;
      }
    }
  }
  return results.map((data) => ({ width, height, data }));
};
