import { encodeTga } from '../texture/textureEncode';
import type { RgbaImage } from '../texture/textureTools';
import { CLIFF, WET, type MapGround } from './mapGround';

export const PREVIEW_SIZE = 128;

const INK = [76, 44, 1] as const;

const WATER_ALPHA = 60;
const SHORE_ALPHA = 230;
const CLIFF_ALPHA = 200;

const TGA_FOOTER = Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 0, ...Array.from('TRUEVISION-XFILE.', (char) => char.charCodeAt(0)), 0]);

export const renderMapPreview = (ground: MapGround): RgbaImage => {
  const pixels = new Uint8Array(PREVIEW_SIZE * PREVIEW_SIZE * 4);
  const border = Math.min(ground.border, Math.floor((Math.min(ground.columns, ground.rows) - 1) / 2));
  const across = Math.max(1, ground.columns - 2 * border);
  const down = Math.max(1, ground.rows - 2 * border);
  const flagsAt = (column: number, row: number) =>
    column < 0 || row < 0 || column >= ground.columns || row >= ground.rows ? 0 : ground.flags[row * ground.columns + column];

  for (let y = 0; y < PREVIEW_SIZE; y++) {
    const row = border + Math.min(down - 1, Math.floor(((PREVIEW_SIZE - 1 - y) * down) / PREVIEW_SIZE));

    for (let x = 0; x < PREVIEW_SIZE; x++) {
      const column = border + Math.min(across - 1, Math.floor((x * across) / PREVIEW_SIZE));
      const flags = flagsAt(column, row);
      const isShore =
        (flags & WET) !== 0 &&
        [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ].some(([dx, dy]) => (flagsAt(column + dx, row + dy) & WET) === 0);
      const alpha = isShore ? SHORE_ALPHA : flags & WET ? WATER_ALPHA : flags & CLIFF ? CLIFF_ALPHA : 0;
      const at = (y * PREVIEW_SIZE + x) * 4;

      pixels.set([...INK, alpha], at);
    }
  }
  return { width: PREVIEW_SIZE, height: PREVIEW_SIZE, pixels };
};

export const encodeMapPreview = (image: RgbaImage): Uint8Array => {
  const tga = encodeTga(image, true);
  const out = new Uint8Array(tga.length + TGA_FOOTER.length);

  out.set(tga);
  out.set(TGA_FOOTER, tga.length);
  return out;
};
