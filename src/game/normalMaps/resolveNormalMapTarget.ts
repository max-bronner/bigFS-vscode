import { getTerrainNormalMapPath, TERRAIN_NORMAL_MAP_SUFFIX, TERRAIN_TEXTURE_FOLDER } from '../terrain/terrainTexture';
import type { NormalMapKind } from './normalMapConventions';

export interface NormalMapSource {
  texturePath: string;
  isNormalMap: boolean;
  material?: {
    normalMap?: string;
    normalMapPath?: string;
  };
}

export interface NormalMapTarget {
  kind: NormalMapKind;
  gamePath: string;
  unused?: 'notNormalMapped' | 'unnamed';
}

const getFolder = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);
const getStem = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]*$/, '');

const isTerrainPath = (path: string) => {
  const lower = path.toLowerCase();

  return lower.startsWith(TERRAIN_TEXTURE_FOLDER) && !lower.slice(TERRAIN_TEXTURE_FOLDER.length).includes('/');
};

export const resolveNormalMapTarget = ({ texturePath, isNormalMap, material }: NormalMapSource): NormalMapTarget => {
  const path = texturePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const isTerrain = isTerrainPath(path);

  if (isNormalMap) {
    return {
      kind: isTerrain && getStem(path).toLowerCase().endsWith(TERRAIN_NORMAL_MAP_SUFFIX) ? 'terrain' : 'model',
      gamePath: path,
    };
  }
  if (isTerrain && !material) {
    return { kind: 'terrain', gamePath: getTerrainNormalMapPath(path) };
  }
  if (material?.normalMap) {
    const name = material.normalMap.replace(/\\/g, '/');

    return { kind: 'model', gamePath: material.normalMapPath ?? `${getFolder(path)}${name.slice(name.lastIndexOf('/') + 1)}` };
  }
  return {
    kind: 'model',
    gamePath: `${getFolder(path)}${getStem(path)}${TERRAIN_NORMAL_MAP_SUFFIX}.tga`,
    unused: material ? 'notNormalMapped' : 'unnamed',
  };
};
