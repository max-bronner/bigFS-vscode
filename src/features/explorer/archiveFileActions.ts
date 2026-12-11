import path from 'path';
import { Uri, WorkspaceEdit, window, workspace, l10n } from 'vscode';
import { toArchiveFileName } from '../../core/entryName';
import { askForName, confirmDeleteArchives } from '../../platform/dialogs';
import { createArchiveFile } from '../../node/createArchiveFile';
import { findRecycledFile } from '../../node/recycleBin';
import type { RecycledFile } from '../../node/recycleBin';
import { refuseDirtyEditors } from './dirtyEditors';
import type { ArchiveDeleteUndo } from './createArchiveDeleteUndo';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import type { ExplorerRow } from '../../services/archives/explorerRow';
import type { VirtualNode } from '../../services/archives/virtualNode';
import { isFolderRow, isSourceRow } from '../../services/archives/explorerRow';

const formatReadOnlyMessage = (names: readonly string[]): string =>
  l10n.t('{0} came with the game, and bigFS keeps the game\'s own archives read-only. Turn off the bigfs.protectGameArchives setting to change {1}.', names.join(', '), names.length === 1 ? 'it' : 'them');

const formatProtectedMessage = (name: string): string =>
  l10n.t('{0} here would count as one of the game\'s own archives, which bigFS keeps read-only, so nothing could be added to it. Use another name or folder, or turn off the bigfs.protectGameArchives setting.', name);

const readFileNames = async (folder: Uri): Promise<Set<string>> =>
  new Set((await workspace.fs.readDirectory(folder)).map(([name]) => name));

const getRowFolder = (
  archiveModel: ArchiveModel,
  row: ExplorerRow,
): { folder: Uri; isProtected: (name: string) => boolean } | undefined => {
  const sourceId = isSourceRow(row)
    ? row.source.id
    : isFolderRow(row)
      ? row.sourceId
      : undefined;
  const source = archiveModel.getSources().find((each) => each.id === sourceId);

  if (!source || !sourceId) {
    return undefined;
  }

  const folderPath = isFolderRow(row) ? row.path : '';

  return {
    folder: folderPath ? Uri.joinPath(source.baseUri, folderPath) : source.baseUri,
    isProtected: (name) =>
      archiveModel.isReadOnly({
        sourceId,
        pathInSource: folderPath ? `${folderPath}/${name}` : name,
        name,
      }),
  };
};

export const createArchive = async (
  archiveModel: ArchiveModel,
  row: ExplorerRow,
): Promise<void> => {
  const target = getRowFolder(archiveModel, row);

  if (!target) {
    return;
  }

  if (target.folder.scheme !== 'file') {
    window.showWarningMessage(l10n.t('A new archive can only be created on a local disk.'));

    return;
  }

  const name = await askForName({
    title: l10n.t('New Archive'),
    takenNames: await readFileNames(target.folder),
    normalizeName: (input) => {
      const result = toArchiveFileName(input);

      return 'name' in result && target.isProtected(result.name)
        ? { error: formatProtectedMessage(result.name) }
        : result;
    },
  });

  if (!name) {
    return;
  }

  try {
    await createArchiveFile(path.join(target.folder.fsPath, name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      window.showErrorMessage(l10n.t('{0} already exists here.', name));

      return;
    }

    throw error;
  }

  window.showInformationMessage(
    l10n.t('Created {0}. Right-click it to add files, or drop them on it.', name),
  );
};

export const copyArchivesInto = async (
  archiveModel: ArchiveModel,
  row: ExplorerRow,
  sourceUris: readonly Uri[],
): Promise<number> => {
  const target = getRowFolder(archiveModel, row);
  const archives = sourceUris.filter(
    (uri) => uri.scheme === 'file' && /\.big$/i.test(uri.path),
  );

  if (!target || !archives.length) {
    return 0;
  }

  const taken = new Set(
    Array.from(await readFileNames(target.folder), (name) => name.toLowerCase()),
  );
  let copied = 0;

  for (const uri of archives) {
    const name = path.basename(uri.fsPath);

    if (taken.has(name.toLowerCase())) {
      window.showWarningMessage(l10n.t('{0} already exists there, so it was not copied.', name));
      continue;
    }

    if (target.isProtected(name)) {
      window.showWarningMessage(l10n.t('{0} It was not copied.', formatProtectedMessage(name)));
      continue;
    }

    taken.add(name.toLowerCase());
    await workspace.fs.copy(uri, Uri.joinPath(target.folder, name), {
      overwrite: false,
    });
    copied += 1;
  }

  return copied;
};

export const renameArchive = async (
  archiveModel: ArchiveModel,
  root: VirtualNode,
): Promise<void> => {
  if (archiveModel.isReadOnly(root.archive)) {
    window.showWarningMessage(formatReadOnlyMessage([root.archive.name]));

    return;
  }

  if (refuseDirtyEditors([root], 'rename')) {
    return;
  }

  const oldPath = root.archive.archivePath;
  const { sourceId, pathInSource } = root.archive;
  const folderPath = pathInSource.split('/').slice(0, -1).join('/');
  const name = await askForName({
    title: l10n.t('Rename Archive'),
    takenNames: await readFileNames(Uri.file(path.dirname(oldPath))),
    currentName: path.basename(oldPath),
    normalizeName: (input) => {
      const result = toArchiveFileName(input);
      const isProtected =
        'name' in result &&
        archiveModel.isReadOnly({
          sourceId,
          pathInSource: folderPath ? `${folderPath}/${result.name}` : result.name,
          name: result.name,
        });

      return isProtected ? { error: formatProtectedMessage(result.name) } : result;
    },
  });

  if (!name || name === path.basename(oldPath)) {
    return;
  }

  const edit = new WorkspaceEdit();

  edit.renameFile(Uri.file(oldPath), Uri.file(path.join(path.dirname(oldPath), name)), {
    overwrite: false,
  });

  if (!(await workspace.applyEdit(edit))) {
    window.showErrorMessage(l10n.t('Could not rename {0}.', path.basename(oldPath)));
  }
};

export const deleteArchives = async (
  archiveModel: ArchiveModel,
  roots: readonly VirtualNode[],
  deleteUndo: ArchiveDeleteUndo,
): Promise<number> => {
  const readOnly = roots.filter((root) => archiveModel.isReadOnly(root.archive));

  if (readOnly.length) {
    window.showWarningMessage(formatReadOnlyMessage(readOnly.map((root) => root.archive.name)));

    return 0;
  }

  if (refuseDirtyEditors(roots, 'delete')) {
    return 0;
  }

  const names = roots.map((root) => root.archive.name);

  if (!(await confirmDeleteArchives(names))) {
    return 0;
  }

  const recycled: RecycledFile[] = [];

  try {
    for (const root of roots) {
      const { archivePath } = root.archive;
      const since = Date.now();

      await workspace.fs.delete(Uri.file(archivePath), { useTrash: true });

      const file = await findRecycledFile(archivePath, since);

      if (file) {
        recycled.push(file);
      }
    }
  } finally {
    deleteUndo.add(recycled);
  }

  return roots.length;
};
