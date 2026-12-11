import type { W3dMaterialTextures } from '../../formats/w3d/listW3dTextureNames';
import { getTextureStem } from '../../formats/w3d/w3dTextureSwaps';

export interface ModelNormalMap {
  stem: string;
  isDrawn: boolean;
  normalMap?: string;
}

export const resolveModelNormalMap = (
  materials: readonly W3dMaterialTextures[],
  opened: string,
  isNormalMap: boolean,
  targetPath: string,
  isTargetNamed: boolean,
): ModelNormalMap => {
  const openedStem = getTextureStem(opened);
  const targetStem = getTextureStem(targetPath);
  const isNamed = (stem: string) => materials.some(({ normalMap }) => !!normalMap && getTextureStem(normalMap) === stem);

  if (isNormalMap || isTargetNamed) {
    return { stem: targetStem, isDrawn: isNamed(targetStem) };
  }
  const normalMap = materials.find(
    ({ textures, normalMap: named }) => named && textures.some((texture) => getTextureStem(texture) === openedStem),
  )?.normalMap;

  return normalMap ? { stem: getTextureStem(normalMap), isDrawn: true, normalMap } : { stem: targetStem, isDrawn: isNamed(targetStem) };
};
