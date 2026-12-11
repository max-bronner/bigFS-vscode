import type { RgbaImage } from '../../formats/texture/textureTools';
import { TERRAIN_SPECULAR_MASK } from './normalMapConventions';
import type { NormalMapConvention } from './normalMapConventions';
import { writeNormalTexel } from './normalTexel';

export type HeightChannel = 'luminance' | 'red' | 'green' | 'blue' | 'alpha';

export interface NormalMapSettings {
  heightFrom: HeightChannel;
  invertHeight: boolean;
  strength: number;
  fineRadius: number;
  broadRadius: number;
  broadShare: number;
  wraps: boolean;
  flipGreen: boolean;
  specular: number;
}

export const DEFAULT_NORMAL_MAP_SETTINGS: NormalMapSettings = {
  heightFrom: 'luminance',
  invertHeight: false,
  strength: 4,
  fineRadius: 0,
  broadRadius: 8,
  broadShare: 0.3,
  wraps: true,
  flipGreen: false,
  specular: TERRAIN_SPECULAR_MASK,
};

export const MAX_BLUR_RADIUS = 128;

const readHeights = (
  { width, height, pixels }: RgbaImage,
  channel: HeightChannel,
  invert: boolean,
): Float32Array => {
  const heights = new Float32Array(width * height);

  for (let index = 0; index < heights.length; index++) {
    const at = index * 4;
    const value =
      channel === 'luminance'
        ? 0.299 * pixels[at] + 0.587 * pixels[at + 1] + 0.114 * pixels[at + 2]
        : pixels[at + ['red', 'green', 'blue', 'alpha'].indexOf(channel)];

    heights[index] = invert ? 1 - value / 255 : value / 255;
  }
  return heights;
};

const blurLines = (
  values: Float32Array,
  lines: number,
  count: number,
  lineStep: number,
  step: number,
  radius: number,
  wraps: boolean,
): Float32Array => {
  const out = new Float32Array(values.length);
  const span = radius * 2 + 1;
  const place = (index: number) =>
    wraps ? ((index % count) + count) % count : Math.min(count - 1, Math.max(0, index));

  for (let line = 0; line < lines; line++) {
    const base = line * lineStep;
    let sum = 0;

    for (let offset = -radius; offset <= radius; offset++) {
      sum += values[base + place(offset) * step];
    }
    for (let index = 0; index < count; index++) {
      out[base + index * step] = sum / span;
      sum += values[base + place(index + radius + 1) * step] - values[base + place(index - radius) * step];
    }
  }
  return out;
};

const blurHeights = (heights: Float32Array, width: number, height: number, radius: number, wraps: boolean) => {
  const taken = Math.min(MAX_BLUR_RADIUS, Math.max(0, Math.round(radius)));
  let blurred = heights;

  if (!taken) {
    return heights;
  }
  for (let pass = 0; pass < 3; pass++) {
    blurred = blurLines(blurred, height, width, width, 1, taken, wraps);
    blurred = blurLines(blurred, width, height, 1, width, taken, wraps);
  }
  return blurred;
};

export const buildNormalMap = (
  source: RgbaImage,
  settings: NormalMapSettings,
  convention: NormalMapConvention,
): RgbaImage => {
  const { width, height } = source;
  const raw = readHeights(source, settings.heightFrom, settings.invertHeight);
  const fine = blurHeights(raw, width, height, settings.fineRadius, settings.wraps);
  const broad = blurHeights(raw, width, height, settings.broadRadius, settings.wraps);
  const share = Math.min(1, Math.max(0, settings.broadShare));
  const pixels = new Uint8Array(width * height * 4);
  const written = { ...convention, greenUp: convention.greenUp !== settings.flipGreen };
  const blue = Math.round(Math.min(1, Math.max(0, settings.specular)) * 255);
  const heightAt = (x: number, y: number) => {
    const column = settings.wraps ? (x + width) % width : Math.min(width - 1, Math.max(0, x));
    const row = settings.wraps ? (y + height) % height : Math.min(height - 1, Math.max(0, y));
    const index = row * width + column;

    return fine[index] * (1 - share) + broad[index] * share;
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const acrossX = (heightAt(x + 1, y) - heightAt(x - 1, y)) / 2;
      const downY = (heightAt(x, y + 1) - heightAt(x, y - 1)) / 2;

      writeNormalTexel(
        pixels,
        (y * width + x) * 4,
        [-acrossX * settings.strength, downY * settings.strength, 1],
        written,
        blue,
        255,
      );
    }
  }
  return { width, height, pixels };
};
