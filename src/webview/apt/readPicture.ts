import { decodeTexture } from '../../formats/texture/textureTools';
import { l10n } from '../../core/l10n';

export const PICTURE_FILES = '.png,.jpg,.jpeg,.webp,.gif,.bmp,.tga,.dds';

export const readPicture = async (file: File): Promise<HTMLCanvasElement> => {
  const canvas = document.createElement('canvas');

  if (/\.(tga|dds)$/i.test(file.name)) {
    const { width, height, pixels } = decodeTexture(file.name, new Uint8Array(await file.arrayBuffer())).levels[0];

    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
    return canvas;
  }

  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error(l10n.t('{0} is not a picture the page can read', file.name));
  });

  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  return canvas;
};

export const readPixels = (canvas: HTMLCanvasElement, left: number, top: number, width: number, height: number): Uint8Array =>
  new Uint8Array(canvas.getContext('2d')!.getImageData(left, top, width, height).data.buffer);
