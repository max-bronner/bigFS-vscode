import type { RgbaImage } from '../../formats/texture/textureTools';

export interface TextureOverrideMessage {
  kind: 'textureOverride';
  stem: string;
  image?: RgbaImage;
}
