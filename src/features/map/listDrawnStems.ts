import { getTextureStem } from '../../formats/w3d/w3dTextureSwaps';
import { getTerrainNormalMapPath } from '../../game/terrain/terrainTexture';
import type { MapToPage } from '../../webview/map/protocol';

export const listDrawnStems = (message: MapToPage): string[] => {
  if ((message.kind === 'terrainTexture' || message.kind === 'terrainTypeTexture') && message.path) {
    return [getTextureStem(message.path), getTextureStem(getTerrainNormalMapPath(message.path))];
  }
  if (message.kind === 'objectModel' && message.model) {
    return (message.model.textureStems ?? []).filter((stem) => stem);
  }
  return [];
};
