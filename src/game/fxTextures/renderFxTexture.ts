import type { RgbaImage } from '../../formats/texture/textureTools';
import { createShapeIntensity } from './fxTextureShapes';
import type { FxTextureShape } from './fxTextureShapes';

export type FxTextureAlpha = 'brightness' | 'separate';

export interface FxFlipbook {
  frames: number;
  framesPerRow: number;
  scaleFrom: number;
  scaleTo: number;
  fadeFrom: number;
  fadeTo: number;
}

export interface FxTextureSettings {
  size: number;
  shape: FxTextureShape;
  colour?: readonly [number, number, number];
  alpha: FxTextureAlpha;
  flipbook?: FxFlipbook;
}

export const MIN_TEXTURE_SIZE = 16;
export const MAX_TEXTURE_SIZE = 512;
const DEFAULT_TEXTURE_SIZE = 128;
const MIN_FRAME_SIZE = 8;

export const clampTextureSize = (size: number): number => {
  if (!Number.isFinite(size) || size <= 0) {
    return DEFAULT_TEXTURE_SIZE;
  }
  return Math.min(Math.max(2 ** Math.round(Math.log2(size)), MIN_TEXTURE_SIZE), MAX_TEXTURE_SIZE);
};

export const clampFlipbook = (flipbook: FxFlipbook, size: number): { framesPerRow: number; frames: number } => {
  const widest = Math.max(1, Math.min(8, size / MIN_FRAME_SIZE));
  const wanted = Number.isFinite(flipbook.framesPerRow) ? Math.max(1, flipbook.framesPerRow) : 1;
  const framesPerRow = Math.min(2 ** Math.round(Math.log2(wanted)), widest);
  const frames = Number.isFinite(flipbook.frames) ? Math.round(Math.min(Math.max(flipbook.frames, 1), framesPerRow * framesPerRow)) : 1;

  return { framesPerRow, frames };
};

const clampUnit = (value: number, low = 0): number => (Number.isFinite(value) ? Math.min(Math.max(value, low), 1) : 1);

export const renderFxTexture = (settings: FxTextureSettings): RgbaImage => {
  const size = clampTextureSize(settings.size);
  const pixels = new Uint8Array(size * size * 4);
  const intensity = createShapeIntensity(settings.shape);
  const [red, green, blue] = (settings.colour ?? [255, 255, 255]).map((channel) => clampUnit(channel / 255));
  const isSeparate = settings.alpha === 'separate';
  const book = settings.flipbook && clampFlipbook(settings.flipbook, size);
  const framesPerRow = book?.framesPerRow ?? 1;
  const frameSize = size / framesPerRow;

  for (let frame = 0; frame < (book?.frames ?? 1); frame++) {
    const progress = book && book.frames > 1 ? frame / (book.frames - 1) : 0;
    const flipbook = settings.flipbook;
    const scale = flipbook ? clampUnit(flipbook.scaleFrom, 0.05) + (clampUnit(flipbook.scaleTo, 0.05) - clampUnit(flipbook.scaleFrom, 0.05)) * progress : 1;
    const fade = flipbook ? clampUnit(flipbook.fadeFrom) + (clampUnit(flipbook.fadeTo) - clampUnit(flipbook.fadeFrom)) * progress : 1;
    const left = (frame % framesPerRow) * frameSize;
    const top = Math.floor(frame / framesPerRow) * frameSize;

    for (let y = 0; y < frameSize; y++) {
      const v = (((y + 0.5) / frameSize) * 2 - 1) / scale;

      for (let x = 0; x < frameSize; x++) {
        const u = (((x + 0.5) / frameSize) * 2 - 1) / scale;
        const value = intensity(u, v) * fade;
        const at = ((top + y) * size + left + x) * 4;
        const shade = isSeparate ? 1 : value;

        pixels[at] = Math.round(red * shade * 255);
        pixels[at + 1] = Math.round(green * shade * 255);
        pixels[at + 2] = Math.round(blue * shade * 255);
        pixels[at + 3] = Math.round(value * 255);
      }
    }
  }
  return { width: size, height: size, pixels };
};
