import type { RgbaImage } from '../../formats/texture/textureTools';
import { blurWrapped } from './blurWrapped';
import { findSmoothPart } from './smoothWrapSeams';

export const evenOutLighting = (image: RgbaImage, radius: number, strength: number): RgbaImage => {
  const { width, height, pixels } = image;
  const count = width * height;
  const smooth = findSmoothPart(image);
  const out = new Uint8Array(pixels);

  for (let channel = 0; channel < 3; channel++) {
    const periodic = new Float64Array(count);
    let total = 0;

    for (let index = 0; index < count; index++) {
      periodic[index] = pixels[index * 4 + channel] - smooth[channel][index];
      total += pixels[index * 4 + channel];
    }
    const mean = total / count;
    const slow = blurWrapped(periodic, width, height, radius);

    for (let index = 0; index < count; index++) {
      const at = index * 4 + channel;
      const light = smooth[channel][index] + slow[index] - mean;

      out[at] = Math.max(0, Math.min(255, Math.round(pixels[at] - strength * light)));
    }
  }
  return { width, height, pixels: out };
};
