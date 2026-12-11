import { FileSystemError, l10n } from 'vscode';
import type { Uri } from 'vscode';
import {
  getInstallFolderCandidates,
  isGameArchive,
  isGameArchiveBelow,
} from '../../game/install/gameArchives';
import type { GameId } from '../../game/install/installLayers';
import type { Archive } from './archive';
import { findSourceFor, getPathInSource } from './archiveSource';
import type { ArchiveSource } from './archiveSource';

export type PolicedArchive = Pick<Archive, 'sourceId' | 'pathInSource' | 'name'>;

export class ProtectedArchiveError extends Error {
  constructor(name: string) {
    super(
      l10n.t('{0} came with the game, and bigFS keeps the game\'s own archives read-only so that looking around changes nothing by accident. Put your change in your mod\'s archive, or turn off the bigfs.protectGameArchives setting.', name),
    );
    this.name = 'ProtectedArchiveError';
  }
}

export interface ArchivePolicy {
  isArchiveReadOnly(archive: PolicedArchive): boolean;
  isGameArchive(archive: PolicedArchive): boolean;
  ensureArchiveWritable(archive: PolicedArchive): void;
  isProtectedPath(archivePath: string): boolean;
  isFileReadOnly(uri: Uri, sources?: readonly ArchiveSource[]): boolean;
}

export const createArchivePolicy = (
  getSources: () => readonly ArchiveSource[],
  isProtectingGameArchives: () => boolean = () => true,
  getInstallFolderGame: (
    sourceId: string,
    folder: string,
  ) => GameId | undefined = () => undefined,
  getInstallPaths: () => readonly string[] = () => [],
): ArchivePolicy => {
  const findSource = (sourceId: string): ArchiveSource | undefined =>
    getSources().find((each) => each.id === sourceId);

  const isProtectedPath = (archivePath: string): boolean =>
    isProtectingGameArchives() &&
    isGameArchiveBelow(archivePath, getInstallPaths());

  const findInstallGame = (source: ArchiveSource, folder: string): GameId | undefined => {
    if (folder) {
      return getInstallFolderGame(source.id, folder);
    }

    return source.kind === 'mod' ? undefined : source.kind;
  };

  const isShipped = (pathInSource: string, source: ArchiveSource): boolean => {
    const installs = getInstallFolderCandidates(pathInSource)
      .map((folder) => ({ folder, game: findInstallGame(source, folder) }))
      .filter((install): install is { folder: string; game: GameId } => !!install.game);

    if (!installs.length) {
      return isGameArchiveBelow(`${source.baseUri.fsPath}/${pathInSource}`, getInstallPaths());
    }

    return installs.some(({ folder, game }) =>
      isGameArchive(game, folder ? pathInSource.slice(folder.length + 1) : pathInSource),
    );
  };

  const isProtected = (pathInSource: string, source: ArchiveSource): boolean =>
    isProtectingGameArchives() && isShipped(pathInSource, source);

  return {
    isProtectedPath,
    isGameArchive: (archive) => {
      const source = findSource(archive.sourceId);

      return !!source && isShipped(archive.pathInSource, source);
    },
    isArchiveReadOnly: (archive) => {
      const source = findSource(archive.sourceId);

      return !source || isProtected(archive.pathInSource, source);
    },
    ensureArchiveWritable: (archive) => {
      const source = findSource(archive.sourceId);

      if (!source) {
        throw FileSystemError.NoPermissions(
          l10n.t('{0} is in a folder bigFS no longer reads, so nothing is written to it. Refresh the archive explorer and try again.', archive.name),
        );
      }

      if (isProtected(archive.pathInSource, source)) {
        throw FileSystemError.NoPermissions(new ProtectedArchiveError(archive.name).message);
      }
    },
    isFileReadOnly: (uri, sources = getSources()) => {
      if (!/\.big$/i.test(uri.path)) {
        return false;
      }

      const source = findSourceFor(sources, uri);

      return source
        ? isProtected(getPathInSource(source, uri), source)
        : isProtectedPath(uri.fsPath);
    },
  };
};
