import type { RgbaImage } from '../../formats/texture/textureTools';

export const transposeImage = ({ width, height, pixels }: RgbaImage): RgbaImage => {
  const out = new Uint8Array(pixels.length);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4;
      const to = (x * height + y) * 4;

      out[to] = pixels[from];
      out[to + 1] = pixels[from + 1];
      out[to + 2] = pixels[from + 2];
      out[to + 3] = pixels[from + 3];
    }
  }
  return { width: height, height: width, pixels: out };
};
