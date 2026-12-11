import type { RgbaImage } from '../../formats/texture/textureTools';
import { quiltWrapSeams } from './quiltWrapSeams';
import { smoothWrapSeams } from './smoothWrapSeams';

export type SeamlessMethod = 'smooth' | 'quilt' | 'both';

export const makeSeamless = (image: RgbaImage, method: SeamlessMethod, band: number): RgbaImage => {
  const smoothed = method === 'quilt' ? image : smoothWrapSeams(image);

  return method === 'smooth' ? smoothed : quiltWrapSeams(smoothed, band);
};
