import type { RgbaImage } from '../../formats/texture/textureTools';
import { oklabToRgb, rgbToOklab } from './convertOklab';
import { measureColours } from './measureColours';
import type { ColourStats } from './measureColours';

export interface ColourMatchParts {
  brightness: boolean;
  contrast: boolean;
  colour: boolean;
}

const MIN_DEVIATION = 1e-4;

export const matchColours = (image: RgbaImage, reference: ColourStats, parts: ColourMatchParts, strength: number): RgbaImage => {
  const own = measureColours(image);
  const scales = [0, 1, 2].map((channel) => {
    const isMatched = channel === 0 ? parts.contrast : parts.colour;

    return isMatched && own.deviation[channel] > MIN_DEVIATION ? reference.deviation[channel] / own.deviation[channel] : 1;
  });
  const targets = [0, 1, 2].map((channel) => ((channel === 0 ? parts.brightness : parts.colour) ? reference.mean[channel] : own.mean[channel]));
  const out = new Uint8Array(image.pixels);
  const lab = [0, 0, 0];
  const matched = [0, 0, 0];

  for (let at = 0; at < out.length; at += 4) {
    rgbToOklab(out[at], out[at + 1], out[at + 2], lab);
    for (let channel = 0; channel < 3; channel++) {
      const moved = (lab[channel] - own.mean[channel]) * scales[channel] + targets[channel];

      matched[channel] = lab[channel] + strength * (moved - lab[channel]);
    }
    oklabToRgb(matched[0], matched[1], matched[2], out, at);
  }
  return { width: image.width, height: image.height, pixels: out };
};
