import { Uri } from 'vscode';
import { getInstallFolderCandidates } from '../../game/install/gameArchives';
import type { GameId, InstallKind } from '../../game/install/installLayers';
import { detectFolderKind, getInstallFolderKey } from './archiveSource';
import type { ArchiveSource } from './archiveSource';

export const recordInstallFolders = async (
  source: ArchiveSource,
  pathInSource: string,
  installFolders: Map<string, GameId>,
  checked: Map<string, Promise<InstallKind>>,
): Promise<void> => {
  for (const folder of getInstallFolderCandidates(pathInSource)) {
    if (!folder) {
      continue;
    }

    const key = getInstallFolderKey(source.id, folder);
    const kind =
      checked.get(key) ??
      detectFolderKind(Uri.joinPath(source.baseUri, ...folder.split('/')));

    checked.set(key, kind);
    const found = await kind;

    if (found !== 'mod') {
      installFolders.set(key, found);
    }
  }
};
