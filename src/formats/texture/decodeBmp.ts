import { l10n } from '../../core/l10n';
import { checkDimensions } from './textureTools';
import type { RgbaImage } from './textureTools';

const FILE_HEADER_LENGTH = 14;
const BI_RGB = 0;
const BI_BITFIELDS = 3;

const MAX_CHANNEL_BITS = 16;

const readMask = (mask: number) => {
  if (!mask) {
    return undefined;
  }
  let shift = 0;

  while (shift < 32 && !((mask >>> shift) & 1)) {
    shift++;
  }
  let bits = 0;

  while (shift + bits < 32 && (mask >>> (shift + bits)) & 1) {
    bits++;
  }
  const dropped = Math.max(0, bits - MAX_CHANNEL_BITS);

  return { shift: shift + dropped, max: 2 ** (bits - dropped) - 1 };
};

export const decodeBmp = (bytes: Uint8Array): RgbaImage => {
  if (bytes.length < FILE_HEADER_LENGTH + 40 || bytes[0] !== 0x42 || bytes[1] !== 0x4d) {
    throw new Error(l10n.t('Not a BMP file'));
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dataOffset = view.getUint32(10, true);
  const infoLength = view.getUint32(14, true);
  const width = view.getInt32(18, true);
  const storedHeight = view.getInt32(22, true);
  const bitCount = view.getUint16(28, true);
  const compression = view.getUint32(30, true);
  const height = Math.abs(storedHeight);
  const isTopDown = storedHeight < 0;

  checkDimensions(width, height);
  if (![8, 24, 32].includes(bitCount) || !(compression === BI_RGB || (compression === BI_BITFIELDS && bitCount === 32))) {
    throw new Error(l10n.t('BMP with {0} bits and compression {1} is not supported', bitCount, compression));
  }
  const rowLength = Math.ceil((width * bitCount) / 32) * 4;

  if (dataOffset + rowLength * height > bytes.length) {
    throw new Error(l10n.t('BMP pixel data runs past the end of the file'));
  }
  const masks =
    compression === BI_BITFIELDS
      ? [0, 4, 8, 12].map((at) => (FILE_HEADER_LENGTH + 40 + at + 4 <= bytes.length && (infoLength > 40 || at < 12) ? view.getUint32(FILE_HEADER_LENGTH + 40 + at, true) : 0))
      : [0x00ff0000, 0x0000ff00, 0x000000ff, 0xff000000];
  const channels = masks.map(readMask);
  const paletteStart = FILE_HEADER_LENGTH + infoLength;
  const pixels = new Uint8Array(width * height * 4);
  let hasAlpha = false;

  for (let y = 0; y < height; y++) {
    const row = dataOffset + (isTopDown ? y : height - 1 - y) * rowLength;

    for (let x = 0; x < width; x++) {
      const to = (y * width + x) * 4;

      if (bitCount === 8) {
        const at = paletteStart + bytes[row + x] * 4;

        if (at + 3 > bytes.length) {
          throw new Error(l10n.t('BMP palette runs past the end of the file'));
        }
        pixels.set([bytes[at + 2], bytes[at + 1], bytes[at], 255], to);
      } else if (bitCount === 24) {
        const at = row + x * 3;

        pixels.set([bytes[at + 2], bytes[at + 1], bytes[at], 255], to);
      } else {
        const value = view.getUint32(row + x * 4, true);

        channels.forEach((channel, index) => {
          pixels[to + index] = channel ? Math.round((((value >>> channel.shift) & channel.max) * 255) / channel.max) : 255;
        });
        hasAlpha ||= !!channels[3] && pixels[to + 3] !== 0;
      }
    }
  }
  if (bitCount === 32 && !hasAlpha) {
    for (let at = 3; at < pixels.length; at += 4) {
      pixels[at] = 255;
    }
  }
  return { width, height, pixels };
};
