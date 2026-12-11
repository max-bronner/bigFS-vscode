import type { RgbaImage } from '../../formats/texture/textureTools';

export interface WrapSeams {
  across: number;
  down: number;
  inside: number;
}

const getDifference = (pixels: Uint8Array, a: number, b: number): number =>
  Math.abs(pixels[a] - pixels[b]) + Math.abs(pixels[a + 1] - pixels[b + 1]) + Math.abs(pixels[a + 2] - pixels[b + 2]);

export const measureWrapSeams = ({ width, height, pixels }: RgbaImage): WrapSeams => {
  let across = 0;
  let down = 0;
  let inside = 0;
  let insideCount = 0;

  for (let y = 0; y < height; y++) {
    const row = y * width;

    across += getDifference(pixels, (row + width - 1) * 4, row * 4);
    for (let x = 1; x < width; x++) {
      inside += getDifference(pixels, (row + x - 1) * 4, (row + x) * 4);
      insideCount++;
    }
  }
  for (let x = 0; x < width; x++) {
    down += getDifference(pixels, ((height - 1) * width + x) * 4, x * 4);
    for (let y = 1; y < height; y++) {
      inside += getDifference(pixels, ((y - 1) * width + x) * 4, (y * width + x) * 4);
      insideCount++;
    }
  }
  return {
    across: across / height / 3,
    down: down / width / 3,
    inside: insideCount ? inside / insideCount / 3 : 0,
  };
};
