import { decodeBmp } from '../../formats/texture/decodeBmp';
import { readJpegSize } from '../../formats/texture/jpegSize';
import { decodeDds, decodeTga } from '../../formats/texture/textureTools';
import type { RgbaImage } from '../../formats/texture/textureTools';

export type DecodePng = (bytes: Uint8Array) => RgbaImage;

export type ImageKind = 'dds' | 'tga' | 'png' | 'bmp' | 'jpg';

export interface ImageShape {
  width: number;
  height: number;
  usesAlpha?: boolean;
}

export const getImageKind = (name: string, bytes: Uint8Array): ImageKind | undefined => {
  if (bytes[0] === 0x44 && bytes[1] === 0x44 && bytes[2] === 0x53 && bytes[3] === 0x20) {
    return 'dds';
  }
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'png';
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    return 'jpg';
  }
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'bmp';
  }
  const extension = /\.([a-z]+)$/i.exec(name)?.[1]?.toLowerCase();

  return extension === 'jpeg' ? 'jpg' : (['dds', 'tga', 'png', 'bmp', 'jpg'] as const).find((kind) => kind === extension);
};

export const usesAlpha = ({ pixels }: RgbaImage): boolean => {
  for (let at = 3; at < pixels.length; at += 4) {
    if (pixels[at] !== 255) {
      return true;
    }
  }
  return false;
};

export const decodeEditedImage = (name: string, bytes: Uint8Array, decodePng: DecodePng): RgbaImage | undefined => {
  switch (getImageKind(name, bytes)) {
    case 'dds': {
      let isFirst = true;
      const isLevelWanted = () => {
        const wanted = isFirst;

        isFirst = false;
        return wanted;
      };

      return decodeDds(bytes, isLevelWanted).levels[0];
    }
    case 'png':
      return decodePng(bytes);
    case 'bmp':
      return decodeBmp(bytes);
    case 'jpg':
      return undefined;
    default:
      return decodeTga(bytes).levels[0];
  }
};

export const readImageShape = (name: string, bytes: Uint8Array, decodePng: DecodePng): ImageShape | undefined => {
  if (getImageKind(name, bytes) === 'jpg') {
    const size = readJpegSize(bytes);

    return size && { width: size[0], height: size[1] };
  }
  const image = decodeEditedImage(name, bytes, decodePng);

  return image && { width: image.width, height: image.height, usesAlpha: usesAlpha(image) };
};
