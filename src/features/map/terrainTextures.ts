import { describeError } from '../../core/errors';
import type { MapTextureClass } from '../../formats/map/mapBlendTiles';
import type { TerrainTextureSources } from '../../game/terrain/resolveClassWidth';
import { getTerrainNormalMapPath, getTerrainTexturePath, readTerrainTexture } from '../../game/terrain/terrainTexture';
import { decodeTexture } from '../../formats/texture/textureTools';
import type { RgbaImage } from '../../formats/texture/textureTools';
import type { TerrainTextureMessage, TextureThumbnailMessage } from '../../webview/map/protocol';
import { l10n } from '../../core/l10n';

export const sendTerrainTextures = async (
  classes: readonly MapTextureClass[],
  sources: TerrainTextureSources,
  post: (message: TerrainTextureMessage) => unknown,
  first = 0,
): Promise<void> => {
  const resolved = new Map<string, Promise<Omit<TerrainTextureMessage, 'kind' | 'textureClass' | 'name'>>>();
  const resolve = async (name: string) => {
    const lines = await sources.readTerrainBlock(name);

    if (!lines) {
      return { path: undefined, bytes: undefined, missing: l10n.t('terrain type {0} is not in terrain.ini', name) };
    }

    const file = readTerrainTexture(lines);

    if (!file) {
      return { path: undefined, bytes: undefined, missing: l10n.t('terrain type {0} names no Texture', name) };
    }

    const path = getTerrainTexturePath(file);
    const bytes = await sources.readFile(path);
    const normalPath = getTerrainNormalMapPath(file);
    const normalBytes = bytes ? await sources.readFile(normalPath).catch(() => undefined) : undefined;

    return bytes
      ? {
          path,
          bytes: new Uint8Array(bytes),
          missing: undefined,
          normalPath: normalBytes ? normalPath : undefined,
          normalBytes: normalBytes && new Uint8Array(normalBytes),
        }
      : { path, bytes: undefined, missing: l10n.t('{0} is not in the load order', path) };
  };

  for (const [textureClass, { name }] of classes.entries()) {
    if (textureClass < first) {
      continue;
    }

    const key = name.toLowerCase();
    let found = resolved.get(key);

    if (!found) {
      found = resolve(name).catch((error: unknown) => ({
        path: undefined,
        bytes: undefined,
        missing: describeError(error),
      }));
      resolved.set(key, found);
    }
    post({ kind: 'terrainTexture', textureClass, name, ...(await found) });
  }
};

export const TEXTURE_THUMBNAIL_PIXELS = 64;

export const shrinkImage = (image: RgbaImage, size: number): RgbaImage => {
  const pixels = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const top = Math.floor((y * image.height) / size);
    const bottom = Math.max(top + 1, Math.floor(((y + 1) * image.height) / size));

    for (let x = 0; x < size; x++) {
      const left = Math.floor((x * image.width) / size);
      const right = Math.max(left + 1, Math.floor(((x + 1) * image.width) / size));
      const sum = [0, 0, 0];

      for (let row = top; row < bottom; row++) {
        for (let column = left; column < right; column++) {
          const from = (row * image.width + column) * 4;

          sum[0] += image.pixels[from];
          sum[1] += image.pixels[from + 1];
          sum[2] += image.pixels[from + 2];
        }
      }

      const count = (bottom - top) * (right - left);
      const to = (y * size + x) * 4;

      pixels[to] = Math.round(sum[0] / count);
      pixels[to + 1] = Math.round(sum[1] / count);
      pixels[to + 2] = Math.round(sum[2] / count);
      pixels[to + 3] = 255;
    }
  }
  return { width: size, height: size, pixels };
};

export const sendTextureThumbnails = async (
  names: readonly string[],
  sources: TerrainTextureSources,
  post: (message: TextureThumbnailMessage) => unknown,
): Promise<void> => {
  for (const name of names) {
    let message: TextureThumbnailMessage;

    try {
      const lines = await sources.readTerrainBlock(name);
      const file = lines && readTerrainTexture(lines);
      const path = file && getTerrainTexturePath(file);
      const bytes = path && (await sources.readFile(path));

      if (!bytes) {
        message = {
          kind: 'textureThumbnail',
          name,
          missing: !lines
            ? l10n.t('terrain type {0} is not in terrain.ini', name)
            : !path
              ? l10n.t('terrain type {0} names no Texture', name)
              : l10n.t('{0} is not in the load order', path),
        };
      } else {
        const [image] = decodeTexture(path, new Uint8Array(bytes)).levels;

        message = { kind: 'textureThumbnail', name, image: shrinkImage(image, TEXTURE_THUMBNAIL_PIXELS) };
      }
    } catch (error) {
      message = { kind: 'textureThumbnail', name, missing: describeError(error) };
    }
    await post(message);
  }
};
