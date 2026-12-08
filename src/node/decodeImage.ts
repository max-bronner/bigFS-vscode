import { decodeTexture } from '../formats/texture/textureTools';
import type { RgbaImage } from '../formats/texture/textureTools';
import { decodePng } from './png';

export const decodeImage = (name: string, bytes: Uint8Array): RgbaImage =>
  /\.png$/i.test(name) ? decodePng(bytes) : decodeTexture(name, bytes).levels[0];
