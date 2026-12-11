import { l10n } from '../../core/l10n';
import { encodeLikeTexture } from '../../formats/texture/encodeLikeTexture';
import { encodeDds, encodeTga } from '../../formats/texture/textureEncode';
import type { RgbaImage } from '../../formats/texture/textureTools';

export interface EncodedTexture {
  content: Uint8Array;
  format: string;
}

const hasTransparency = ({ pixels }: RgbaImage): boolean => pixels.some((value, index) => index % 4 === 3 && value < 255);

export const encodeEditedTexture = (
  name: string,
  image: RgbaImage,
  original: { name: string; bytes: Uint8Array } | undefined,
  encodePng: (image: RgbaImage) => Uint8Array,
): EncodedTexture => {
  const extension = /\.([^.]+)$/.exec(name)?.[1].toLowerCase();
  const isSameKind = original !== undefined && /\.([^.]+)$/.exec(original.name)?.[1].toLowerCase() === extension;

  if (extension === 'png') {
    return { content: encodePng(image), format: 'PNG' };
  }
  if (extension !== 'dds' && extension !== 'tga') {
    throw new Error(l10n.t('A texture is saved as TGA, DDS or PNG, not {0}', name));
  }
  if (isSameKind) {
    return encodeLikeTexture(name, original.bytes, image);
  }
  const hasAlpha = hasTransparency(image);

  if (extension === 'dds') {
    const format = hasAlpha ? 'DXT5' : 'DXT1';

    return { content: encodeDds(image, format, true), format };
  }
  return { content: encodeTga(image, hasAlpha), format: hasAlpha ? l10n.t('TGA 32-bit') : l10n.t('TGA 24-bit') };
};
