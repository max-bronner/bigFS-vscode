import { l10n } from '../../core/l10n';
import { encodeDds, encodeTga } from './textureEncode';
import type { DdsFormat } from './textureEncode';
import { hasTgaAlpha, readDdsLayout } from './textureTools';
import type { RgbaImage } from './textureTools';

const DDS_FORMATS: readonly DdsFormat[] = ['DXT1', 'DXT3', 'DXT5'];

export interface TextureLikeOriginal {
  content: Uint8Array;
  format: string;
}

export const encodeLikeTexture = (name: string, original: Uint8Array, image: RgbaImage): TextureLikeOriginal => {
  if (/\.dds$/i.test(name)) {
    const layout = readDdsLayout(original);
    const format = DDS_FORMATS.find((each) => each === layout.format) ?? 'RGBA';

    return { content: encodeDds(image, format, layout.levelCount), format };
  }
  const hasAlpha = hasTgaAlpha(original);

  return { content: encodeTga(image, hasAlpha), format: hasAlpha ? l10n.t('TGA 32-bit') : l10n.t('TGA 24-bit') };
};
