import type { NormalMapConvention } from './normalMapConventions';

export type ImageNormal = [number, number, number];

const toByte = (value: number) => Math.min(255, Math.max(0, Math.round((value * 0.5 + 0.5) * 255)));
const fromByte = (byte: number) => (byte / 255) * 2 - 1;

export const readNormalTexel = (pixels: Uint8Array, at: number, convention: NormalMapConvention): ImageNormal => {
  const x = fromByte(pixels[at]);
  const green = fromByte(pixels[at + 1]);
  const y = convention.greenUp ? green : -green;
  const z = convention.blueIsNormal ? fromByte(pixels[at + 2]) : Math.sqrt(Math.max(0, 1 - x * x - y * y));

  return [x, y, z];
};

export const writeNormalTexel = (
  pixels: Uint8Array,
  at: number,
  [x, y, z]: ImageNormal,
  convention: NormalMapConvention,
  blue: number,
  alpha: number,
): void => {
  const length = Math.hypot(x, y, z) || 1;

  pixels[at] = toByte(x / length);
  pixels[at + 1] = toByte(((convention.greenUp ? 1 : -1) * y) / length);
  pixels[at + 2] = convention.blueIsNormal ? toByte(z / length) : blue;
  pixels[at + 3] = alpha;
};
