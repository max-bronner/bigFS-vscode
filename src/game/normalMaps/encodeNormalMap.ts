import { l10n } from '../../core/l10n';
import { encodeLikeTexture } from '../../formats/texture/encodeLikeTexture';
import type { TextureLikeOriginal } from '../../formats/texture/encodeLikeTexture';
import { encodeDds, encodeTga } from '../../formats/texture/textureEncode';
import type { RgbaImage } from '../../formats/texture/textureTools';

export const encodeNormalMap = (gamePath: string, image: RgbaImage, original?: Uint8Array): TextureLikeOriginal => {
  if (original) {
    return encodeLikeTexture(gamePath, original, image);
  }
  return /\.dds$/i.test(gamePath)
    ? { content: encodeDds(image, 'RGBA', true), format: l10n.t('DDS uncompressed') }
    : { content: encodeTga(image, false), format: l10n.t('TGA 24-bit') };
};
