import { hashPoint } from '../noise';

export type GenerationStage = 'options' | 'layout' | 'regions' | 'roles' | 'layers' | 'rims' | 'routes' | 'water' | 'terrain' | 'erosion' | 'paint' | 'forests' | 'details';

export const getStageSeed = (seed: number, stage: GenerationStage, candidate = 0): number => {
  let hash = candidate ? hashPoint(seed >>> 0, candidate, 0xc4d) : seed >>> 0;

  for (let at = 0; at < stage.length; at++) {
    hash = hashPoint(hash, stage.charCodeAt(at), 0x5ea9);
  }
  return hash;
};
