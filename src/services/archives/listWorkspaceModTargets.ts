import { Uri } from 'vscode';
import type { ArchiveModel } from './archiveModel';
import { listModTargets } from './modTargets';
import type { ModTarget } from './modTargets';

export type ModTargetArchives = Pick<ArchiveModel, 'getSources' | 'getArchivesOf' | 'isReadOnlyUri'>;

export const listWorkspaceModTargets = (archives: ModTargetArchives, last?: ModTarget): ModTarget[] => {
  const sources = archives.getSources().filter((source) => !source.base);

  return listModTargets({
    last,
    folders: sources
      .filter((source) => source.kind === 'mod' && !source.external && source.baseUri.scheme === 'file')
      .map((source) => source.baseUri.fsPath),
    archives: sources.flatMap((source) => archives.getArchivesOf(source.id).map((archive) => archive.archivePath)),
    isReadOnlyArchive: (archivePath) => archives.isReadOnlyUri(Uri.file(archivePath)),
  });
};
