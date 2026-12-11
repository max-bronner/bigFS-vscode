import type { RgbaImage } from '../../formats/texture/textureTools';

export const wrapImage = ({ width, height, pixels }: RgbaImage, shiftX: number, shiftY: number): RgbaImage => {
  const out = new Uint8Array(pixels.length);
  const startX = ((shiftX % width) + width) % width;
  const startY = ((shiftY % height) + height) % height;

  for (let y = 0; y < height; y++) {
    const fromRow = ((y + startY) % height) * width * 4;
    const toRow = y * width * 4;
    const firstRun = (width - startX) * 4;

    out.set(pixels.subarray(fromRow + startX * 4, fromRow + width * 4), toRow);
    out.set(pixels.subarray(fromRow, fromRow + startX * 4), toRow + firstRun);
  }
  return { width, height, pixels: out };
};
