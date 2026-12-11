import { decompressEar, isEarWrapped } from '../refpack/refpack';
import { listW3dTextureNames } from './listW3dTextureNames';
import { getTextureStem } from './w3dTextureSwaps';

export interface TextureModel {
  file: string;
  isTexture: boolean;
  isNormalMap: boolean;
  normalMaps: string[];
}

export interface TextureModelIndex {
  add(file: string, bytes: Uint8Array): void;
  find(texture: string): TextureModel[];
}

export const createTextureModelIndex = (): TextureModelIndex => {
  const byStem = new Map<string, Map<string, TextureModel>>();

  const take = (file: string, name: string): TextureModel => {
    const stem = getTextureStem(name);
    const models = byStem.get(stem) ?? new Map<string, TextureModel>();
    const model = models.get(file) ?? { file, isTexture: false, isNormalMap: false, normalMaps: [] };

    models.set(file, model);
    byStem.set(stem, models);
    return model;
  };

  return {
    add(file, bytes) {
      const key = file.toLowerCase();

      for (const { textures, normalMap } of listW3dTextureNames(isEarWrapped(bytes) ? decompressEar(bytes) : bytes)) {
        for (const texture of textures) {
          const model = take(key, texture);

          model.isTexture = true;
          if (normalMap && !model.normalMaps.some((each) => each.toLowerCase() === normalMap.toLowerCase())) {
            model.normalMaps.push(normalMap);
          }
        }
        if (normalMap) {
          take(key, normalMap).isNormalMap = true;
        }
      }
    },
    find: (texture) =>
      [...(byStem.get(getTextureStem(texture))?.values() ?? [])]
        .sort((a, b) => a.file.localeCompare(b.file))
        .map((model) => ({ ...model, normalMaps: [...model.normalMaps] })),
  };
};
