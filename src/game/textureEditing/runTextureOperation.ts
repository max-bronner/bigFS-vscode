import type { RgbaImage } from '../../formats/texture/textureTools';
import { adjustImage } from './adjustImage';
import type { ImageAdjustments } from './adjustImage';
import { blendEdges } from './blendEdges';
import type { EdgeBlendMode } from './blendEdges';
import { evenOutLighting } from './evenOutLighting';
import { makeSeamless } from './makeSeamless';
import type { SeamlessMethod } from './makeSeamless';
import { matchColours } from './matchColours';
import type { ColourMatchParts } from './matchColours';
import type { ColourStats } from './measureColours';
import { offsetByHalf } from './offsetByHalf';
import { resizeImage } from './resizeImage';

export type TextureOperation =
  | { kind: 'adjust'; adjustments: ImageAdjustments }
  | { kind: 'blendEdges'; mode: EdgeBlendMode; band: number }
  | { kind: 'makeSeamless'; method: SeamlessMethod; band: number }
  | { kind: 'evenOutLighting'; radius: number; strength: number }
  | { kind: 'matchColours'; reference: ColourStats; parts: ColourMatchParts; strength: number }
  | { kind: 'offsetByHalf' }
  | { kind: 'resize'; width: number; height: number };

const MAX_SIDE = 4096;

export const runTextureOperation = (image: RgbaImage, operation: TextureOperation): RgbaImage => {
  switch (operation.kind) {
    case 'adjust':
      return adjustImage(image, operation.adjustments);
    case 'blendEdges':
      return blendEdges(image, operation.band, operation.mode);
    case 'makeSeamless':
      return makeSeamless(image, operation.method, operation.band);
    case 'evenOutLighting':
      return evenOutLighting(image, operation.radius, operation.strength);
    case 'matchColours':
      return matchColours(image, operation.reference, operation.parts, operation.strength);
    case 'offsetByHalf':
      return offsetByHalf(image);
    case 'resize': {
      const width = Math.max(1, Math.min(MAX_SIDE, Math.round(operation.width)));
      const height = Math.max(1, Math.min(MAX_SIDE, Math.round(operation.height)));

      return resizeImage(image, width, height);
    }
  }
};
