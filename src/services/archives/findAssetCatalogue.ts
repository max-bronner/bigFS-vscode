import { FileType, Uri, workspace } from 'vscode';
import { ASSET_CATALOGUE_NAME } from '../../formats/asset/assetCatalogue';
import type { ArchiveSource } from './archiveSource';

export const findAssetCatalogue = async (
  source: ArchiveSource,
): Promise<Uri | undefined> => {
  if (source.baseUri.scheme !== 'file') {
    return undefined;
  }

  try {
    const [name] =
      (await workspace.fs.readDirectory(source.baseUri)).find(
        ([each, type]) =>
          type === FileType.File && each.toLowerCase() === ASSET_CATALOGUE_NAME,
      ) ?? [];

    return name === undefined ? undefined : Uri.joinPath(source.baseUri, name);
  } catch {
    return undefined;
  }
};
