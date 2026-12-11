import { l10n } from '../../core/l10n';
import { MAX_TEXTURE_PIXELS, TILE_PIXELS } from '../../formats/map/mapTextureClasses';
import type { RgbaImage } from '../../formats/texture/textureTools';

export type TerrainTextureFit = 'scale' | 'pad';

export const TERRAIN_TEXTURE_SIDES: readonly number[] = Array.from(
  { length: MAX_TEXTURE_PIXELS / TILE_PIXELS },
  (_, index) => (index + 1) * TILE_PIXELS,
);

export interface TerrainImageShape {
  width: number;
  height: number;
  usesAlpha: boolean;
}

export const suggestTerrainTextureSide = (width: number, height: number, fit: TerrainTextureFit): number => {
  const tiles = (fit === 'pad' ? Math.ceil : Math.round)(Math.max(width, height) / TILE_PIXELS);

  return Math.min(Math.max(tiles, 1), MAX_TEXTURE_PIXELS / TILE_PIXELS) * TILE_PIXELS;
};

export const isTerrainTextureSide = (side: number): boolean => TERRAIN_TEXTURE_SIDES.includes(side);

export const describeTerrainTextureFit = (shape: TerrainImageShape, side: number, fit: TerrainTextureFit): string[] => {
  const { width, height } = shape;
  const notes: string[] = [];

  if (fit === 'scale') {
    if (width !== height) {
      notes.push(l10n.t('Stretched from {0}×{1} into a square', width, height));
    }
    if (Math.max(width, height) < side) {
      notes.push(l10n.t('Enlarged from {0}×{1}, softer than the image', width, height));
    } else if (width === height && width > side) {
      notes.push(l10n.t('Reduced from {0}×{1}', width, height));
    }
  } else {
    if (width > side || height > side) {
      notes.push(l10n.t('Cut from {0}×{1} to its middle {2}×{2}', width, height, side));
    }
    if (width < side || height < side) {
      notes.push(l10n.t('Filled out to {0}×{0} by repeating the image, which shows a seam', side));
    }
  }
  if (shape.usesAlpha) {
    notes.push(l10n.t('Its alpha is dropped: the game draws terrain opaque'));
  }
  return notes;
};

type AxisTaps = { pixel: number; weight: number }[][];

const getAxisTaps = (length: number, toLength: number): AxisTaps => {
  const scale = length / toLength;

  return Array.from({ length: toLength }, (_, index) => {
    if (toLength < length) {
      const start = index * scale;
      const end = start + scale;
      const taps: { pixel: number; weight: number }[] = [];

      for (let pixel = Math.floor(start); pixel < Math.min(Math.ceil(end), length); pixel++) {
        taps.push({ pixel, weight: (Math.min(end, pixel + 1) - Math.max(start, pixel)) / scale });
      }
      return taps;
    }

    const at = Math.max(0, (index + 0.5) * scale - 0.5);
    const first = Math.min(length - 1, Math.floor(at));
    const second = Math.min(length - 1, first + 1);

    return [
      { pixel: first, weight: 1 - (at - first) },
      { pixel: second, weight: at - first },
    ];
  });
};

const scaleImage = ({ width, height, pixels }: RgbaImage, side: number): Uint8Array => {
  const columnTaps = getAxisTaps(width, side);
  const rowTaps = getAxisTaps(height, side);
  const across = new Float32Array(height * side * 3);

  for (let row = 0; row < height; row++) {
    for (let x = 0; x < side; x++) {
      for (const { pixel, weight } of columnTaps[x]) {
        for (let channel = 0; channel < 3; channel++) {
          across[(row * side + x) * 3 + channel] += pixels[(row * width + pixel) * 4 + channel] * weight;
        }
      }
    }
  }

  const out = new Uint8Array(side * side * 4);

  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const to = (y * side + x) * 4;

      for (let channel = 0; channel < 3; channel++) {
        let sum = 0;

        for (const { pixel, weight } of rowTaps[y]) {
          sum += across[(pixel * side + x) * 3 + channel] * weight;
        }
        out[to + channel] = Math.min(255, Math.max(0, Math.round(sum)));
      }
      out[to + 3] = 255;
    }
  }
  return out;
};

const padImage = ({ width, height, pixels }: RgbaImage, side: number): Uint8Array => {
  const out = new Uint8Array(side * side * 4);
  const left = width > side ? Math.floor((width - side) / 2) : 0;
  const top = height > side ? Math.floor((height - side) / 2) : 0;

  for (let y = 0; y < side; y++) {
    const row = height > side ? y + top : y % height;

    for (let x = 0; x < side; x++) {
      const column = width > side ? x + left : x % width;
      const from = (row * width + column) * 4;
      const to = (y * side + x) * 4;

      out[to] = pixels[from];
      out[to + 1] = pixels[from + 1];
      out[to + 2] = pixels[from + 2];
      out[to + 3] = 255;
    }
  }
  return out;
};

export const fitTerrainTexture = (image: RgbaImage, side: number, fit: TerrainTextureFit): RgbaImage => {
  if (!isTerrainTextureSide(side)) {
    throw new Error(l10n.t('A terrain texture is {0} to {1} pixels square, in steps of {0}, not {2}', TILE_PIXELS, MAX_TEXTURE_PIXELS, side));
  }
  if (!(image.width > 0 && image.height > 0) || image.pixels.length < image.width * image.height * 4) {
    throw new Error(l10n.t('The image holds fewer pixels than its size says'));
  }
  if (image.width === side && image.height === side) {
    const pixels = new Uint8Array(image.pixels.subarray(0, side * side * 4));

    for (let at = 3; at < pixels.length; at += 4) {
      pixels[at] = 255;
    }
    return { width: side, height: side, pixels };
  }
  return { width: side, height: side, pixels: fit === 'scale' ? scaleImage(image, side) : padImage(image, side) };
};
