import type { RgbaImage } from '../../formats/texture/textureTools';

const HEAT_START = 2;
const HEAT_FULL = 6;

export const mapSeamHeat = ({ width, height, pixels }: RgbaImage): RgbaImage => {
  const steps = new Float32Array(width * height);
  let total = 0;

  for (let y = 0; y < height; y++) {
    const above = ((y + height - 1) % height) * width;

    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      const left = (y * width + ((x + width - 1) % width)) * 4;
      const top = (above + x) * 4;
      let step = 0;

      for (let channel = 0; channel < 3; channel++) {
        step += Math.abs(pixels[at + channel] - pixels[left + channel]) + Math.abs(pixels[at + channel] - pixels[top + channel]);
      }
      steps[y * width + x] = step;
      total += step;
    }
  }
  const mean = Math.max(1, total / steps.length);
  const out = new Uint8Array(width * height * 4);

  for (let index = 0; index < steps.length; index++) {
    const heat = Math.min(1, Math.max(0, (steps[index] / mean - HEAT_START) / (HEAT_FULL - HEAT_START)));

    out[index * 4] = 255;
    out[index * 4 + 1] = Math.round(64 * (1 - heat));
    out[index * 4 + 3] = Math.round(heat * 230);
  }
  return { width, height, pixels: out };
};
