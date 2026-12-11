import { encodeTga } from '../../formats/texture/textureEncode';
import type { LoadFile } from '../../formats/w3d/w3dSceneDraws';
import { getTextureStem } from '../../formats/w3d/w3dTextureSwaps';

const FLAT_SIZE = 4;

export const addFlatNormalMap = (loadFile: LoadFile, stem: string): LoadFile => {
  const flat = encodeTga(
    { width: FLAT_SIZE, height: FLAT_SIZE, pixels: new Uint8Array(FLAT_SIZE * FLAT_SIZE * 4).map((_, at) => [128, 128, 255, 255][at % 4]) },
    false,
  );

  return async (fileName) => {
    const read = await loadFile(fileName);

    return read ?? (/\.tga$/i.test(fileName) && getTextureStem(fileName) === stem ? flat : undefined);
  };
};
