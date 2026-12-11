import { TILE_PIXELS } from '../../formats/map/mapTextureClasses';
import type { RgbaImage } from '../../formats/texture/textureTools';

const CELLS_ACROSS = 8;
const CELLS_DOWN = 6;

export const composeTerrainBlend = (under: RgbaImage, over: RgbaImage): RgbaImage => {
  const width = CELLS_ACROSS * TILE_PIXELS;
  const height = CELLS_DOWN * TILE_PIXELS;
  const pixels = new Uint8Array(width * height * 4);
  const edge = (CELLS_ACROSS / 2) * TILE_PIXELS;
  const middle = (CELLS_DOWN / 2) * TILE_PIXELS;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const distance = y < middle ? x - edge : x - edge + (y - middle);
      const opacity = Math.min(1, Math.max(0, distance / TILE_PIXELS));
      const at = (y * width + x) * 4;
      const fromUnder = ((y % under.height) * under.width + (x % under.width)) * 4;
      const fromOver = ((y % over.height) * over.width + (x % over.width)) * 4;

      for (let channel = 0; channel < 3; channel++) {
        pixels[at + channel] = Math.round(under.pixels[fromUnder + channel] * (1 - opacity) + over.pixels[fromOver + channel] * opacity);
      }
      pixels[at + 3] = 255;
    }
  }
  return { width, height, pixels };
};
