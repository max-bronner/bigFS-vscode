import type { Uri } from 'vscode';
import { listTextureFiles } from '../../formats/w3d/w3dSceneDraws';
import type { FileLocation, TextureSource } from '../../webview/preview/protocol';

export interface TextureFileLookup {
  findUri(fileName: string): Promise<Uri | undefined>;
  isGameFile(uri: Uri): boolean;
  describe(uri: Uri): FileLocation | undefined;
}

export const findTextureUri = async (
  name: string,
  findUri: TextureFileLookup['findUri'],
): Promise<Uri | undefined> => {
  for (const file of listTextureFiles(name)) {
    const found = await findUri(file);

    if (found) {
      return found;
    }
  }
  return undefined;
};

export const findTextureSources = (
  textures: readonly { stem: string; name: string }[],
  lookup: TextureFileLookup,
): Promise<TextureSource[]> =>
  Promise.all(
    textures.map(async ({ stem, name }): Promise<TextureSource> => {
      const uri = await findTextureUri(name, lookup.findUri);

      return uri
        ? { stem, origin: lookup.isGameFile(uri) ? 'game' : 'mod', location: lookup.describe(uri) }
        : { stem, origin: 'missing' };
    }),
  );
