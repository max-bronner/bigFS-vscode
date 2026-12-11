import type { RgbaImage } from '../../formats/texture/textureTools';
import { transposeImage } from './transposeImage';

export type EdgeBlendMode = 'crossFade' | 'mirror';

const getSeamWeight = (distance: number, band: number): number => {
  const t = Math.min(1, distance / band);

  return 1 - t * t * (3 - 2 * t);
};

const blendColumns = ({ width, height, pixels }: RgbaImage, band: number, mode: EdgeBlendMode): Uint8Array => {
  const out = new Uint8Array(pixels);
  const half = Math.floor(width / 2);

  for (let x = 0; x < width; x++) {
    const distance = Math.min(x, width - 1 - x);

    if (distance >= band) {
      continue;
    }
    const weight = mode === 'crossFade' ? getSeamWeight(distance, band) : getSeamWeight(distance, band) / 2;
    const from = mode === 'crossFade' ? (x + half) % width : width - 1 - x;

    for (let y = 0; y < height; y++) {
      const at = (y * width + x) * 4;
      const other = (y * width + from) * 4;

      for (let channel = 0; channel < 4; channel++) {
        out[at + channel] = Math.round(pixels[at + channel] * (1 - weight) + pixels[other + channel] * weight);
      }
    }
  }
  return out;
};

export const blendEdges = (image: RgbaImage, band: number, mode: EdgeBlendMode): RgbaImage => {
  const across = Math.max(1, Math.min(Math.floor(image.width / 2), Math.round(band)));
  const down = Math.max(1, Math.min(Math.floor(image.height / 2), Math.round(band)));
  const sideways = { ...image, pixels: blendColumns(image, across, mode) };
  const turned = transposeImage(sideways);

  return transposeImage({ ...turned, pixels: blendColumns(turned, down, mode) });
};
