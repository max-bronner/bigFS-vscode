import { l10n } from '../../core/l10n';
import { MAX_TEXTURE_PIXELS, TILE_PIXELS, getClassWidth } from '../../formats/map/mapTextureClasses';
import { getTerrainTexturePath, readTerrainTexture, readTextureWidth } from './terrainTexture';

export interface TerrainTextureSources {
  readTerrainBlock(name: string): Promise<string[] | undefined>;
  readFile(path: string): Promise<Uint8Array | undefined>;
}

export const resolveClassWidth = async (name: string, sources: TerrainTextureSources): Promise<number> => {
  const lines = await sources.readTerrainBlock(name);

  if (!lines) {
    throw new Error(l10n.t('Terrain type {0} is not in terrain.ini', name));
  }

  const file = readTerrainTexture(lines);

  if (!file) {
    throw new Error(l10n.t('Terrain type {0} names no Texture', name));
  }

  const path = getTerrainTexturePath(file);
  const bytes = await sources.readFile(path);
  const pixels = bytes && readTextureWidth(bytes);

  if (!bytes) {
    throw new Error(l10n.t('{0} is not in the load order', path));
  }

  if (pixels === undefined) {
    throw new Error(l10n.t('{0} is too short to say how wide it is', path));
  }

  const width = getClassWidth(pixels);

  if (!width) {
    throw new Error(l10n.t('{0} is {1} pixels wide; a terrain texture is {2} to {3}', path, pixels, TILE_PIXELS, MAX_TEXTURE_PIXELS));
  }
  return width;
};
