import { l10n } from '../../core/l10n';
import { encodeLikeTexture } from '../../formats/texture/encodeLikeTexture';
import { hasPowerOfTwoSides } from '../../formats/texture/textureTargets';
import { readDdsLayout } from '../../formats/texture/textureTools';
import type { ImageEditPlan } from './planImageEdit';
import { decodeEditedImage, getImageKind, readImageShape, usesAlpha } from './readImageShape';
import type { DecodePng, ImageShape } from './readImageShape';

export type ImageWarning =
  | { kind: 'resized'; from: ImageShape; to: ImageShape }
  | { kind: 'notPowerOfTwo'; to: ImageShape }
  | { kind: 'alphaAdded' }
  | { kind: 'alphaRemoved' };

export interface ImageSave {
  content: Uint8Array;
  format: string;
  isNormalised: boolean;
  warnings: ImageWarning[];
}

const listWarnings = (from: ImageShape | undefined, to: ImageShape | undefined): ImageWarning[] => {
  if (!to) {
    return [];
  }
  const warnings: ImageWarning[] = [];

  if (from && (from.width !== to.width || from.height !== to.height)) {
    warnings.push({ kind: 'resized', from, to });
  }
  if (!hasPowerOfTwoSides(to)) {
    warnings.push({ kind: 'notPowerOfTwo', to });
  }
  if (from?.usesAlpha !== undefined && to.usesAlpha !== undefined && from.usesAlpha !== to.usesAlpha) {
    warnings.push({ kind: to.usesAlpha ? 'alphaAdded' : 'alphaRemoved' });
  }
  return warnings;
};

const isLikeOriginal = (saved: Uint8Array, original: Uint8Array): boolean => {
  try {
    const [left, right] = [readDdsLayout(saved), readDdsLayout(original)];

    return left.format === right.format && left.levelCount === right.levelCount;
  } catch {
    return false;
  }
};

export const convertImageSave = (savedName: string, saved: Uint8Array, plan: ImageEditPlan, decodePng: DecodePng): ImageSave => {
  const kind = getImageKind(savedName, saved);
  const originalKind = getImageKind(plan.name, plan.original) ?? 'tga';

  if (!plan.isDds && kind === originalKind) {
    return { content: saved, format: originalKind.toUpperCase(), isNormalised: false, warnings: listWarnings(plan.shape, readImageShape(savedName, saved, decodePng)) };
  }
  if (!plan.isDds && originalKind !== 'tga') {
    throw new Error(l10n.t('{0} holds {1}, not the {2} the image is; save it as {2}', savedName, (kind ?? '?').toUpperCase(), originalKind.toUpperCase()));
  }
  const image = decodeEditedImage(savedName, saved, decodePng);

  if (!image) {
    throw new Error(l10n.t('{0} is a JPEG, which bigFS does not turn back into a DDS or TGA; save it as PNG, TGA or DDS', savedName));
  }
  const shape = { width: image.width, height: image.height, usesAlpha: usesAlpha(image) };
  const warnings = listWarnings(plan.shape, shape);

  if (kind === 'dds' && isLikeOriginal(saved, plan.original)) {
    return { content: saved, format: readDdsLayout(saved).format, isNormalised: false, warnings };
  }
  const encoded = encodeLikeTexture(plan.name, plan.original, image);

  return { ...encoded, isNormalised: plan.isDds ? kind === 'dds' : true, warnings };
};
