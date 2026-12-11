import * as path from 'path';
import { scanInstalls } from './installScan';
import type { ScanOptions } from './installScan';
import type { BaseArchive } from './modPackage';

export const listBaseArchives = async (
  folders: string | readonly string[],
  options: ScanOptions = {},
): Promise<{ archives: BaseArchive[]; unreadable: string[] }> => {
  const layers = typeof folders === 'string' ? [folders] : folders;
  const { installs } = await scanInstalls(layers, options);
  const archives: BaseArchive[] = [];

  installs.forEach((install, layer) => {
    if (install.loose.length) {
      archives.push({
        path: `${path.basename(install.folder)} (loose files)`,
        layer,
        loose: true,
        entries: new Set(
          install.loose.map((file) => file.entryPath.toLowerCase()),
        ),
      });
    }

    for (const archive of install.archives) {
      archives.push({
        path: archive.pathInInstall,
        layer,
        entries: new Set(
          archive.files.map((file) => file.entryPath.toLowerCase()),
        ),
      });
    }
  });

  return {
    archives,
    unreadable: installs.flatMap((install) => install.unreadable),
  };
};
