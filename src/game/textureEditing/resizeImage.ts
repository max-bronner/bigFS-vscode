import type { RgbaImage } from '../../formats/texture/textureTools';

const getCubicWeight = (distance: number): number => {
  const x = Math.abs(distance);

  if (x < 1) {
    return 1.5 * x * x * x - 2.5 * x * x + 1;
  }
  return x < 2 ? -0.5 * x * x * x + 2.5 * x * x - 4 * x + 2 : 0;
};

const resampleAxis = (pixels: Uint8Array, from: number, to: number, lines: number, isRows: boolean): Uint8Array => {
  const out = new Uint8Array(to * lines * 4);
  const ratio = from / to;
  const spread = Math.max(1, ratio);
  const reach = Math.ceil(2 * spread);
  const sum = [0, 0, 0, 0];

  for (let index = 0; index < to; index++) {
    const centre = (index + 0.5) * ratio - 0.5;
    const first = Math.floor(centre) - reach + 1;
    const weights: number[] = [];
    let total = 0;

    for (let tap = first; tap <= Math.floor(centre) + reach; tap++) {
      const weight = getCubicWeight((tap - centre) / spread);

      weights.push(weight);
      total += weight;
    }
    for (let line = 0; line < lines; line++) {
      sum.fill(0);
      for (let tap = 0; tap < weights.length; tap++) {
        const source = (((first + tap) % from) + from) % from;
        const at = (isRows ? line * from + source : source * lines + line) * 4;

        for (let channel = 0; channel < 4; channel++) {
          sum[channel] += pixels[at + channel] * weights[tap];
        }
      }
      const at = (isRows ? line * to + index : index * lines + line) * 4;

      for (let channel = 0; channel < 4; channel++) {
        out[at + channel] = Math.max(0, Math.min(255, Math.round(sum[channel] / total)));
      }
    }
  }
  return out;
};

export const resizeImage = (image: RgbaImage, width: number, height: number): RgbaImage => {
  if (width === image.width && height === image.height) {
    return { width, height, pixels: new Uint8Array(image.pixels) };
  }
  const rows = resampleAxis(image.pixels, image.width, width, image.height, true);

  return { width, height, pixels: resampleAxis(rows, image.height, height, width, false) };
};
