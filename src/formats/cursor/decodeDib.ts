import { l10n } from '../../core/l10n';
export const MAX_CURSOR_DIMENSION = 512;

const HEADER_LENGTH = 40;

interface DibImage {
  width: number;
  height: number;
  pixels: Uint8Array;
}

const rowStride = (width: number, bitsPerPixel: number) =>
  Math.ceil((width * bitsPerPixel) / 32) * 4;

export const decodeDib = (bytes: Uint8Array): DibImage => {
  if (bytes.length < HEADER_LENGTH) {
    throw new Error(l10n.t('Too short for a bitmap header'));
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerSize = view.getUint32(0, true);
  const width = view.getInt32(4, true);
  const storedHeight = view.getInt32(8, true);
  const bitsPerPixel = view.getUint16(14, true);
  const compression = view.getUint32(16, true);
  const colourCount = view.getUint32(32, true);
  const isTopDown = storedHeight < 0;
  const height = Math.abs(storedHeight) / 2;

  if (headerSize < HEADER_LENGTH || headerSize > bytes.length) {
    throw new Error(l10n.t('Bitmap header size {0} is not valid', headerSize));
  }

  if (
    width <= 0 ||
    !Number.isInteger(height) ||
    !height ||
    width > MAX_CURSOR_DIMENSION ||
    height > MAX_CURSOR_DIMENSION
  ) {
    throw new Error(
      l10n.t('Image size {0}x{1} is outside 1 to {2}', width, Math.abs(storedHeight) / 2, MAX_CURSOR_DIMENSION),
    );
  }

  if (![1, 4, 8, 24, 32].includes(bitsPerPixel)) {
    throw new Error(l10n.t('{0} bits a pixel is not supported', bitsPerPixel));
  }

  if (compression !== 0) {
    throw new Error(l10n.t('Bitmap compression {0} is not supported', compression));
  }

  let at = headerSize;
  let palette: Uint8Array | undefined;

  if (bitsPerPixel <= 8) {
    const entries = Math.min(
      colourCount || 1 << bitsPerPixel,
      1 << bitsPerPixel,
    );

    if (at + entries * 4 > bytes.length) {
      throw new Error(l10n.t('The colour table runs past the end of the data'));
    }

    palette = bytes.subarray(at, at + entries * 4);
    at += entries * 4;
  }

  const colourStride = rowStride(width, bitsPerPixel);
  const maskStride = rowStride(width, 1);

  if (at + colourStride * height > bytes.length) {
    throw new Error(l10n.t('The pixel data runs past the end of the data'));
  }

  const colourStart = at;
  const maskStart = at + colourStride * height;
  const hasMask = maskStart + maskStride * height <= bytes.length;
  const pixels = new Uint8Array(width * height * 4);
  let hasAlpha = false;

  for (let row = 0; row < height; row++) {
    const shown = isTopDown ? row : height - 1 - row;
    const colourRow = colourStart + row * colourStride;

    for (let column = 0; column < width; column++) {
      const to = (shown * width + column) * 4;

      if (bitsPerPixel >= 24) {
        const from = colourRow + column * (bitsPerPixel / 8);

        pixels[to] = bytes[from + 2];
        pixels[to + 1] = bytes[from + 1];
        pixels[to + 2] = bytes[from];
        pixels[to + 3] = bitsPerPixel === 32 ? bytes[from + 3] : 255;
        hasAlpha ||= bitsPerPixel === 32 && bytes[from + 3] !== 0;
      } else {
        const bit = column * bitsPerPixel;
        const index =
          (bytes[colourRow + (bit >> 3)] >> (8 - bitsPerPixel - (bit & 7))) &
          ((1 << bitsPerPixel) - 1);
        const entry = index * 4;

        pixels[to] = (palette as Uint8Array)[entry + 2] ?? 0;
        pixels[to + 1] = (palette as Uint8Array)[entry + 1] ?? 0;
        pixels[to + 2] = (palette as Uint8Array)[entry] ?? 0;
        pixels[to + 3] = 255;
      }
    }
  }

  if (bitsPerPixel === 32 && !hasAlpha) {
    for (let alpha = 3; alpha < pixels.length; alpha += 4) {
      pixels[alpha] = 255;
    }
  }

  if (hasMask && !hasAlpha) {
    for (let row = 0; row < height; row++) {
      const shown = isTopDown ? row : height - 1 - row;
      const maskRow = maskStart + row * maskStride;

      for (let column = 0; column < width; column++) {
        if ((bytes[maskRow + (column >> 3)] >> (7 - (column & 7))) & 1) {
          pixels[(shown * width + column) * 4 + 3] = 0;
        }
      }
    }
  }

  return { width, height, pixels };
};
