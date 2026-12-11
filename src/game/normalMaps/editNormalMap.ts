import type { RgbaImage } from '../../formats/texture/textureTools';
import type { NormalMapConvention } from './normalMapConventions';
import { readNormalTexel, writeNormalTexel } from './normalTexel';

export interface NormalMapEdit {
  strength: number;
  flipGreen: boolean;
  detail?: RgbaImage;
  detailAmount: number;
}

export const KEEP_NORMAL_MAP: NormalMapEdit = { strength: 1, flipGreen: false, detailAmount: 0.5 };

export const editNormalMap = (normalMap: RgbaImage, edit: NormalMapEdit, convention: NormalMapConvention): RgbaImage => {
  const { width, height } = normalMap;
  const read = { ...convention, greenUp: convention.greenUp !== edit.flipGreen };
  const pixels = new Uint8Array(normalMap.pixels.length);
  const detail = edit.detail;
  const amount = detail ? Math.min(1, Math.max(0, edit.detailAmount)) : 0;
  const strength = Math.max(0, edit.strength);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      const [nx, ny, nz] = readNormalTexel(normalMap.pixels, at, read);
      let tiltX = nx * strength;
      let tiltY = ny * strength;

      if (detail && amount) {
        const detailAt =
          (Math.min(detail.height - 1, Math.floor((y * detail.height) / height)) * detail.width +
            Math.min(detail.width - 1, Math.floor((x * detail.width) / width))) *
          4;
        const [dx, dy] = readNormalTexel(detail.pixels, detailAt, convention);

        tiltX += dx * amount;
        tiltY += dy * amount;
      }
      writeNormalTexel(pixels, at, [tiltX, tiltY, nz], convention, normalMap.pixels[at + 2], normalMap.pixels[at + 3]);
    }
  }
  return { width, height, pixels };
};
