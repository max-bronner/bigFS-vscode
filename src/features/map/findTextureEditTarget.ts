import type * as vscode from 'vscode';
import { l10n } from '../../core/l10n';
import type { MapTextureClass } from '../../formats/map/mapBlendTiles';
import type { TerrainTextureSources } from '../../game/terrain/resolveClassWidth';
import { getTerrainTexturePath, readTerrainTexture } from '../../game/terrain/terrainTexture';

export interface TerrainTextureFiles extends Pick<TerrainTextureSources, 'readTerrainBlock'> {
  findUri(path: string): Promise<vscode.Uri | undefined>;
}

export const MAX_REFERENCE_TEXTURES = 16;

export const findTerrainTextureFile = async (name: string, files: TerrainTextureFiles): Promise<vscode.Uri | string> => {
  const lines = await files.readTerrainBlock(name);

  if (!lines) {
    return l10n.t('terrain type {0} is not in terrain.ini', name);
  }

  const file = readTerrainTexture(lines);

  if (!file) {
    return l10n.t('terrain type {0} names no Texture', name);
  }

  const path = getTerrainTexturePath(file);

  return (await files.findUri(path)) ?? l10n.t('{0} is not in the load order', path);
};

export interface ClassTexture {
  name: string;
  uri: vscode.Uri;
}

export const listClassTextures = async (classes: readonly MapTextureClass[], files: TerrainTextureFiles): Promise<ClassTexture[]> => {
  const names = [...new Map(classes.map(({ name }) => [name.toLowerCase(), name])).values()];
  const found = await Promise.all(names.map(async (name) => ({ name, uri: await findTerrainTextureFile(name, files).catch(() => '') })));
  const seen = new Set<string>();

  return found.filter((entry): entry is ClassTexture => {
    if (typeof entry.uri === 'string' || seen.has(entry.uri.toString())) {
      return false;
    }
    seen.add(entry.uri.toString());
    return true;
  });
};

export interface TextureEditTarget {
  texture: vscode.Uri;
  references: vscode.Uri[];
}

export const findTextureEditTarget = async (
  classes: readonly MapTextureClass[],
  name: string,
  files: TerrainTextureFiles,
): Promise<TextureEditTarget | string> => {
  const texture = await findTerrainTextureFile(name, files);

  if (typeof texture === 'string') {
    return l10n.t('{0} cannot be opened in the texture editor: {1}', name, texture);
  }

  const others = await listClassTextures(
    classes.filter((entry) => entry.name.toLowerCase() !== name.toLowerCase()),
    files,
  );

  return {
    texture,
    references: others
      .map((entry) => entry.uri)
      .filter((uri) => uri.toString() !== texture.toString())
      .slice(0, MAX_REFERENCE_TEXTURES),
  };
};
