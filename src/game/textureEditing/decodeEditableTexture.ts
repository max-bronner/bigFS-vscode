import { l10n } from '../../core/l10n';
import { decodeTexture } from '../../formats/texture/textureTools';
import type { RgbaImage } from '../../formats/texture/textureTools';

export const EDITABLE_TEXTURE_FILE = /\.(tga|dds|png)$/i;

export interface EditableTexture {
  image: RgbaImage;
  format: string;
}

export const decodeEditableTexture = (name: string, bytes: Uint8Array, decodePng: (bytes: Uint8Array) => RgbaImage): EditableTexture => {
  if (/\.png$/i.test(name)) {
    return { image: decodePng(bytes), format: 'PNG' };
  }
  if (!EDITABLE_TEXTURE_FILE.test(name)) {
    throw new Error(l10n.t('The texture editor opens TGA, DDS and PNG files, not {0}', name));
  }
  const decoded = decodeTexture(name, bytes);

  return { image: decoded.levels[0], format: decoded.format };
};
