import type { RgbaImage } from '../../formats/texture/textureTools';
import { wrapImage } from './wrapImage';

export const offsetByHalf = (image: RgbaImage, isUndone = false): RgbaImage => {
  const shiftX = Math.floor(image.width / 2);
  const shiftY = Math.floor(image.height / 2);

  return isUndone ? wrapImage(image, -shiftX, -shiftY) : wrapImage(image, shiftX, shiftY);
};
