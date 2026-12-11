import { l10n } from '../../core/l10n';
import { resampleLanczos } from '../../core/resampleLanczos';
import type { EdgeMode, Plane } from '../../core/resampleLanczos';
import { sharpenRcas } from '../../core/sharpenRcas';
import type { RgbaImage } from '../../formats/texture/textureTools';

export interface ColourPlanes {
  width: number;
  height: number;
  data: Float32Array;
}

export interface ColourScaler {
  padding: number;
  scale(colour: ColourPlanes): ColourPlanes;
}

export interface UpscaleOptions {
  scale: number;
  isTiling: boolean;
  isPowerOfTwo: boolean;
  sharpness?: number;
}

export const MAX_UPSCALED_SIDE = 8192;

export const getNearestPowerOfTwo = (length: number): number => 2 ** Math.max(0, Math.round(Math.log2(length)));

const isPowerOfTwo = (length: number) => length > 0 && (length & (length - 1)) === 0;

const getPlane = (planes: ColourPlanes, channel: number): Plane => {
  const size = planes.width * planes.height;

  return { width: planes.width, height: planes.height, data: planes.data.subarray(channel * size, (channel + 1) * size) };
};

const resampleColour = (colour: ColourPlanes, width: number, height: number, edge: EdgeMode): ColourPlanes => {
  const data = new Float32Array(3 * width * height);

  for (let channel = 0; channel < 3; channel++) {
    data.set(resampleLanczos(getPlane(colour, channel), width, height, edge).data, channel * width * height);
  }
  return { width, height, data };
};

const padColour = (colour: ColourPlanes, padding: number, edge: EdgeMode): ColourPlanes => {
  const { width, height } = colour;
  const paddedWidth = width + 2 * padding;
  const paddedHeight = height + 2 * padding;
  const data = new Float32Array(3 * paddedWidth * paddedHeight);
  const reach = (at: number, size: number) =>
    edge === 'wrap' ? (((at % size) + size) % size) : Math.min(size - 1, Math.max(0, at));

  for (let channel = 0; channel < 3; channel++) {
    const from = channel * width * height;
    const to = channel * paddedWidth * paddedHeight;

    for (let y = 0; y < paddedHeight; y++) {
      const row = from + reach(y - padding, height) * width;

      for (let x = 0; x < paddedWidth; x++) {
        data[to + y * paddedWidth + x] = colour.data[row + reach(x - padding, width)];
      }
    }
  }
  return { width: paddedWidth, height: paddedHeight, data };
};

const cropColour = (colour: ColourPlanes, left: number, top: number, width: number, height: number): ColourPlanes => {
  const data = new Float32Array(3 * width * height);

  for (let channel = 0; channel < 3; channel++) {
    const from = channel * colour.width * colour.height;

    for (let y = 0; y < height; y++) {
      const start = from + (top + y) * colour.width + left;

      data.set(colour.data.subarray(start, start + width), (channel * height + y) * width);
    }
  }
  return { width, height, data };
};

const readColour = ({ width, height, pixels }: RgbaImage): ColourPlanes => {
  const size = width * height;
  const data = new Float32Array(3 * size);

  for (let at = 0; at < size; at++) {
    data[at] = pixels[at * 4] / 255;
    data[size + at] = pixels[at * 4 + 1] / 255;
    data[2 * size + at] = pixels[at * 4 + 2] / 255;
  }
  return { width, height, data };
};

const readAlpha = ({ width, height, pixels }: RgbaImage): Plane | undefined => {
  const data = new Float32Array(width * height);
  let isOpaque = true;

  for (let at = 0; at < data.length; at++) {
    data[at] = pixels[at * 4 + 3] / 255;
    isOpaque &&= pixels[at * 4 + 3] === 255;
  }
  return isOpaque ? undefined : { width, height, data };
};

const toByte = (value: number) => Math.min(255, Math.max(0, Math.round(value * 255)));

export const upscaleTexture = (image: RgbaImage, options: UpscaleOptions, scaler: ColourScaler): RgbaImage => {
  const edge: EdgeMode = options.isTiling ? 'wrap' : 'clamp';
  let width = image.width * options.scale;
  let height = image.height * options.scale;

  if (options.isPowerOfTwo) {
    width = isPowerOfTwo(width) ? width : getNearestPowerOfTwo(width);
    height = isPowerOfTwo(height) ? height : getNearestPowerOfTwo(height);
  }
  if (Math.max(width, height, image.width * options.scale, image.height * options.scale) > MAX_UPSCALED_SIDE) {
    throw new Error(l10n.t('{0}×{1} would be larger than {2} on a side', image.width * options.scale, image.height * options.scale, MAX_UPSCALED_SIDE));
  }

  let colour = readColour(image);
  let reached = 1;

  while (reached < options.scale) {
    const padded = padColour(colour, scaler.padding, edge);
    const scaled = scaler.scale(padded);
    const factor = scaled.width / padded.width;

    if (!Number.isInteger(factor) || factor < 2 || scaled.height !== padded.height * factor || scaled.data.length !== 3 * scaled.width * scaled.height) {
      throw new Error(l10n.t('The upscaler gave back {0}×{1} for {2}×{3}, which no whole factor explains', scaled.width, scaled.height, padded.width, padded.height));
    }
    colour = cropColour(scaled, scaler.padding * factor, scaler.padding * factor, colour.width * factor, colour.height * factor);
    reached *= factor;
  }
  if (colour.width !== width || colour.height !== height) {
    colour = resampleColour(colour, width, height, edge);
  }
  if (options.sharpness !== undefined) {
    const sharpened = sharpenRcas([0, 1, 2].map((channel) => getPlane(colour, channel)), options.sharpness, edge);

    sharpened.forEach((plane, channel) => colour.data.set(plane.data, channel * width * height));
  }

  const alpha = readAlpha(image);
  const scaledAlpha = alpha && resampleLanczos(alpha, width, height, edge);
  const size = width * height;
  const pixels = new Uint8Array(size * 4);

  for (let at = 0; at < size; at++) {
    pixels[at * 4] = toByte(colour.data[at]);
    pixels[at * 4 + 1] = toByte(colour.data[size + at]);
    pixels[at * 4 + 2] = toByte(colour.data[2 * size + at]);
    pixels[at * 4 + 3] = scaledAlpha ? toByte(scaledAlpha.data[at]) : 255;
  }
  return { width, height, pixels };
};
