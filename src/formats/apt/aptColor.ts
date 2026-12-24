export type ColorBytes = [number, number, number, number];

export const unpackArgb = (word: number): ColorBytes => [(word >>> 16) & 255, (word >>> 8) & 255, word & 255, word >>> 24];

export const packArgb = ([red, green, blue, alpha]: Readonly<ColorBytes>): number =>
  ((alpha << 24) | (red << 16) | (green << 8) | blue) >>> 0;

export const unpackAbgr = (word: number): ColorBytes => [word & 255, (word >>> 8) & 255, (word >>> 16) & 255, word >>> 24];

export const packAbgr = ([red, green, blue, alpha]: Readonly<ColorBytes>): number =>
  ((alpha << 24) | (blue << 16) | (green << 8) | red) >>> 0;
