import type { RgbaImage } from '../../formats/texture/textureTools';
import { transformFourier2d } from './transformFourier';

export const findSmoothPart = ({ width, height, pixels }: RgbaImage): Float64Array[] => {
  const count = width * height;
  const getBoundary = (channel: number): Float64Array => {
    const boundary = new Float64Array(count);

    for (let y = 0; y < height; y++) {
      const step = pixels[(y * width + width - 1) * 4 + channel] - pixels[y * width * 4 + channel];

      boundary[y * width] += step;
      boundary[y * width + width - 1] -= step;
    }
    for (let x = 0; x < width; x++) {
      const step = pixels[((height - 1) * width + x) * 4 + channel] - pixels[x * 4 + channel];

      boundary[x] += step;
      boundary[(height - 1) * width + x] -= step;
    }
    return boundary;
  };
  const solve = (real: Float64Array, imaginary: Float64Array) => {
    transformFourier2d(real, imaginary, width, height, false);
    for (let y = 0; y < height; y++) {
      const cosY = 2 * Math.cos((2 * Math.PI * y) / height);

      for (let x = 0; x < width; x++) {
        const index = y * width + x;
        const denominator = 2 * Math.cos((2 * Math.PI * x) / width) + cosY - 4;

        real[index] = index === 0 ? 0 : real[index] / denominator;
        imaginary[index] = index === 0 ? 0 : imaginary[index] / denominator;
      }
    }
    transformFourier2d(real, imaginary, width, height, true);
  };
  const red = getBoundary(0);
  const green = getBoundary(1);
  const blue = getBoundary(2);

  solve(red, green);
  solve(blue, new Float64Array(count));
  return [red, green, blue];
};

export const smoothWrapSeams = (image: RgbaImage, strength = 1): RgbaImage => {
  const smooth = findSmoothPart(image);
  const out = new Uint8Array(image.pixels);

  for (let index = 0; index < image.width * image.height; index++) {
    for (let channel = 0; channel < 3; channel++) {
      const at = index * 4 + channel;

      out[at] = Math.max(0, Math.min(255, Math.round(image.pixels[at] - strength * smooth[channel][index])));
    }
  }
  return { width: image.width, height: image.height, pixels: out };
};
