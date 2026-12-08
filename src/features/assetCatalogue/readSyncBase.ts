import type { AssetCatalogue } from '../../formats/asset/assetCatalogue';

export const readSyncBase = async (
  comparedPath: string,
  targetPath: string,
  compared: AssetCatalogue,
  read: (filePath: string) => Promise<AssetCatalogue>,
): Promise<AssetCatalogue> =>
  targetPath.toLowerCase() === comparedPath.toLowerCase() ? read(targetPath) : compared;
