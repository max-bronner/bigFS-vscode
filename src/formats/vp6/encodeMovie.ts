import { writeVp6 } from './container';
import { Vp6Encoder, pictureFromRgba } from './encoder';
import { l10n } from '../../core/l10n';

export interface FrameSource {
  width: number;
  height: number;
  rateNumerator: number;
  rateDenominator: number;
  alpha: boolean;
  next(): Promise<Uint8Array | undefined>;
}

export interface MovieOptions {
  quality: number;
  keyInterval?: number;
  progress?: (frames: number) => void;
  cancelled?: () => boolean;
}

export const MAX_SIDE = 255 * 16;

export const MAX_GAME_WIDTH = 1024;

export const validateMovieSize = (
  width: number,
  height: number,
): string | undefined => {
  if (!Number.isInteger(width) || !Number.isInteger(height)) {
    return l10n.t('A movie is whole pixels a side');
  }
  if (width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE) {
    return l10n.t('A VP6 movie is 1 to {0} pixels a side', MAX_SIDE);
  }
  if (width % 2) {
    return l10n.t('The width must be even; the game draws a movie of odd width skewed');
  }
  return undefined;
};

export const getGameWidthWarning = (width: number): string | undefined =>
  width > MAX_GAME_WIDTH
    ? l10n.t('The BFME games\' engine plays movies up to {0} pixels wide, so the game may crash at this width.', MAX_GAME_WIDTH)
    : undefined;

const toEven = (value: number) => Math.max(2, 2 * Math.round(value / 2));

export const fitMovieSize = (
  width: number,
  height: number,
): [number, number] => {
  const fit = Math.min(1, MAX_GAME_WIDTH / width, MAX_SIDE / height);

  return [toEven(width * fit), toEven(height * fit)];
};

export const encodeMovie = async (
  source: FrameSource,
  options: MovieOptions,
): Promise<Uint8Array | undefined> => {
  const { width, height } = source;
  const sizeError = validateMovieSize(width, height);

  if (sizeError) {
    throw new Error(sizeError);
  }

  const colour = new Vp6Encoder({ quality: options.quality });
  const alpha = new Vp6Encoder({ quality: options.quality });
  const keyInterval = Math.max(
    1,
    Math.round(
      options.keyInterval ??
        (2 * source.rateNumerator) / Math.max(1, source.rateDenominator),
    ),
  );
  const frames: { colour: Uint8Array; isKey: boolean; alpha?: Uint8Array }[] =
    [];

  for (;;) {
    if (options.cancelled?.()) {
      return undefined;
    }

    const rgba = await source.next();

    if (!rgba) {
      break;
    }
    if (rgba.length < width * height * 4) {
      throw new Error(l10n.t('Frame {0} is smaller than the movie', frames.length + 1));
    }
    const forceKey = frames.length % keyInterval === 0;
    const coded = colour.encode(pictureFromRgba(rgba, width, height), forceKey);

    frames.push({
      colour: coded.data,
      isKey: coded.isKey,
      alpha: source.alpha
        ? alpha.encode(pictureFromRgba(rgba, width, height, true), coded.isKey)
            .data
        : undefined,
    });
    options.progress?.(frames.length);
  }

  if (!frames.length) {
    throw new Error(l10n.t('The source has no frames'));
  }
  return writeVp6({
    width,
    height,
    rateNumerator: source.rateNumerator,
    rateDenominator: source.rateDenominator,
    frames,
  });
};

export const resizeRgba = (
  rgba: Uint8Array,
  width: number,
  height: number,
  toWidth: number,
  toHeight: number,
): Uint8Array => {
  if (width === toWidth && height === toHeight) {
    return rgba;
  }

  const out = new Uint8Array(toWidth * toHeight * 4);

  for (let y = 0; y < toHeight; y++) {
    const sy = Math.max(0, ((y + 0.5) * height) / toHeight - 0.5);
    const y0 = Math.min(height - 1, Math.floor(sy));
    const y1 = Math.min(height - 1, y0 + 1);
    const fy = sy - y0;

    for (let x = 0; x < toWidth; x++) {
      const sx = Math.max(0, ((x + 0.5) * width) / toWidth - 0.5);
      const x0 = Math.min(width - 1, Math.floor(sx));
      const x1 = Math.min(width - 1, x0 + 1);
      const fx = sx - x0;

      for (let channel = 0; channel < 4; channel++) {
        const at = (yy: number, xx: number) =>
          rgba[(yy * width + xx) * 4 + channel];
        const top = at(y0, x0) * (1 - fx) + at(y0, x1) * fx;
        const bottom = at(y1, x0) * (1 - fx) + at(y1, x1) * fx;

        out[(y * toWidth + x) * 4 + channel] = Math.round(
          top * (1 - fy) + bottom * fy,
        );
      }
    }
  }
  return out;
};
