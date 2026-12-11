import { l10n } from '../../core/l10n';
import { encodeDds, encodeTga } from '../../formats/texture/textureEncode';
import type { DdsFormat } from '../../formats/texture/textureEncode';
import { hasTgaAlpha, readDdsLayout } from '../../formats/texture/textureTools';
import type { RgbaImage } from '../../formats/texture/textureTools';

const DDS_FORMATS: readonly DdsFormat[] = ['DXT1', 'DXT3', 'DXT5'];

export interface EncodedUpscale {
  content: Uint8Array;
  format: string;
}

export const encodeUpscaledTexture = (
  name: string,
  original: Uint8Array,
  image: RgbaImage,
  encodePng: (image: RgbaImage) => Uint8Array,
): EncodedUpscale => {
  if (/\.dds$/i.test(name)) {
    const layout = readDdsLayout(original);
    const format = DDS_FORMATS.find((each) => each === layout.format) ?? 'RGBA';

    return { content: encodeDds(image, format, layout.levelCount > 1), format: `DDS ${format}` };
  }
  if (/\.tga$/i.test(name)) {
    const hasAlpha = hasTgaAlpha(original);

    return { content: encodeTga(image, hasAlpha), format: hasAlpha ? l10n.t('TGA 32-bit') : l10n.t('TGA 24-bit') };
  }
  return { content: encodePng(image), format: 'PNG' };
};
