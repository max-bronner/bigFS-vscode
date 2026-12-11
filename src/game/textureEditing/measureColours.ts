import type { RgbaImage } from '../../formats/texture/textureTools';
import { rgbToOklab } from './convertOklab';

export interface ColourStats {
  mean: [number, number, number];
  deviation: [number, number, number];
  count: number;
}

export const measureColours = ({ pixels }: RgbaImage): ColourStats => {
  const hasVisible = pixels.some((value, index) => index % 4 === 3 && value > 0);
  const sums = [0, 0, 0];
  const squares = [0, 0, 0];
  const lab = [0, 0, 0];
  let count = 0;

  for (let at = 0; at < pixels.length; at += 4) {
    if (hasVisible && pixels[at + 3] === 0) {
      continue;
    }
    rgbToOklab(pixels[at], pixels[at + 1], pixels[at + 2], lab);
    for (let channel = 0; channel < 3; channel++) {
      sums[channel] += lab[channel];
      squares[channel] += lab[channel] * lab[channel];
    }
    count++;
  }
  const mean = sums.map((sum) => (count ? sum / count : 0)) as ColourStats['mean'];
  const deviation = squares.map((square, channel) => (count ? Math.sqrt(Math.max(0, square / count - mean[channel] ** 2)) : 0)) as ColourStats['deviation'];

  return { mean, deviation, count };
};

export const poolColourStats = (all: readonly ColourStats[]): ColourStats | undefined => {
  const count = all.reduce((sum, each) => sum + each.count, 0);

  if (!count) {
    return undefined;
  }
  const mean = [0, 1, 2].map((channel) => all.reduce((sum, each) => sum + each.mean[channel] * each.count, 0) / count) as ColourStats['mean'];
  const deviation = [0, 1, 2].map((channel) => {
    const square = all.reduce((sum, each) => sum + (each.deviation[channel] ** 2 + each.mean[channel] ** 2) * each.count, 0) / count;

    return Math.sqrt(Math.max(0, square - mean[channel] ** 2));
  }) as ColourStats['deviation'];

  return { mean, deviation, count };
};
