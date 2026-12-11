import { Uri, commands, workspace } from 'vscode';
import type { TextureModel } from '../../formats/w3d/textureModelIndex';
import type { Delivery } from '../../node/modPackage';
import { settings } from '../../platform/settings';
import type { ArchiveSource } from '../archives/archiveSource';
import { findAssetCatalogue } from '../archives/findAssetCatalogue';
import type { GameFileRef } from '../archives/gameViewModel';
import type { Services } from '../createServices';
import type { TextureModelProgress } from '../textureModels';

export interface PackageCall {
  folder: Uri;
  name: string;
  delivery: Delivery;
  archive: Uri;
}

export interface AssetToolServices {
  findTextureModels(texture: string, near: Uri, onProgress?: (progress: TextureModelProgress) => void): Promise<TextureModel[]>;
  findCatalogue(source: ArchiveSource): Promise<Uri | undefined>;
  readFileTime(ref: GameFileRef): Promise<number>;
  readFileSize(uri: Uri): Promise<number | undefined>;
  packageMod(call: PackageCall): Promise<{ packed: number } | { error: string }>;
  isPreviewImagesOn(): boolean;
}

export const createAssetToolServices = (services: Services): AssetToolServices => ({
  findTextureModels: (texture, near, onProgress) => services.textureModels.find(texture, near, onProgress),
  findCatalogue: (source) => findAssetCatalogue(source),
  readFileTime: async (ref) => (await workspace.fs.stat(ref.kind === 'loose' ? ref.uri : Uri.file(ref.node.archive.archivePath))).mtime,
  readFileSize: async (uri) =>
    workspace.fs.stat(uri).then(
      (stat) => stat.size,
      () => undefined,
    ),
  packageMod: async (call) => {
    try {
      const answer = await commands.executeCommand<{ packed: number } | undefined>('bigfs.packageMod', {
        folder: call.folder,
        name: call.name,
        delivery: call.delivery,
        target: call.archive,
        confirm: false,
      });

      return answer ?? { error: 'Package Mod did not answer.' };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  },
  isPreviewImagesOn: () => settings.agentPreviewImages.get(),
});
