import { describeError } from '../core/errors';
import type { PriorityQueue } from '../core/createPriorityQueue';
import { decodeTexture } from '../formats/texture/textureTools';
import type { RgbaImage } from '../formats/texture/textureTools';

export const TEXTURE_THUMBNAIL_PIXELS = 64;

export interface TextureThumbnail {
  name: string;
  image?: RgbaImage;
  missing?: string;
}

export type ThumbnailFile = { path: string; bytes: Uint8Array } | { missing: string };

export interface ThumbnailOptions {
  queue?: PriorityQueue;
  isOpaque: boolean;
}

export const shrinkImage = (image: RgbaImage, size: number, isOpaque: boolean): RgbaImage => {
  const pixels = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const top = Math.floor((y * image.height) / size);
    const bottom = Math.max(top + 1, Math.floor(((y + 1) * image.height) / size));

    for (let x = 0; x < size; x++) {
      const left = Math.floor((x * image.width) / size);
      const right = Math.max(left + 1, Math.floor(((x + 1) * image.width) / size));
      const sum = [0, 0, 0, 0];

      for (let row = top; row < bottom; row++) {
        for (let column = left; column < right; column++) {
          const from = (row * image.width + column) * 4;

          sum[0] += image.pixels[from];
          sum[1] += image.pixels[from + 1];
          sum[2] += image.pixels[from + 2];
          sum[3] += image.pixels[from + 3];
        }
      }

      const count = (bottom - top) * (right - left);
      const to = (y * size + x) * 4;

      pixels[to] = Math.round(sum[0] / count);
      pixels[to + 1] = Math.round(sum[1] / count);
      pixels[to + 2] = Math.round(sum[2] / count);
      pixels[to + 3] = isOpaque ? 255 : Math.round(sum[3] / count);
    }
  }
  return { width: size, height: size, pixels };
};

export const sendTextureThumbnails = async (
  names: readonly string[],
  findFile: (name: string) => Promise<ThumbnailFile>,
  post: (thumbnail: TextureThumbnail) => unknown,
  { queue, isOpaque }: ThumbnailOptions,
): Promise<void> => {
  const readThumbnail = async (name: string): Promise<TextureThumbnail> => {
    try {
      const file = await findFile(name);

      if ('missing' in file) {
        return { name, missing: file.missing };
      }

      const [image] = decodeTexture(file.path, new Uint8Array(file.bytes)).levels;

      return { name, image: shrinkImage(image, TEXTURE_THUMBNAIL_PIXELS, isOpaque) };
    } catch (error) {
      return { name, missing: describeError(error) };
    }
  };

  if (queue) {
    await Promise.all(names.map(async (name) => post(await queue.run(name.toLowerCase(), () => readThumbnail(name)))));
    return;
  }
  for (const name of names) {
    await post(await readThumbnail(name));
  }
};
