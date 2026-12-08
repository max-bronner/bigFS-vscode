import {
  FileType,
  ProgressLocation,
  Uri,
  window,
  workspace, l10n,
} from 'vscode';
import type { Disposable } from 'vscode';
import path from 'path';
import { writeArchiveFile } from '../../node/archiveFile';
import type { BigFileEntry } from '../../formats/big/bigFormat';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import { isSkippedFromPackage } from '../../node/modPackage';
import { recordPackedArchive } from '../../services/archives/packagedOutputs';
import { formatCount } from '../../core/messages';
import { registerCommand } from '../../platform/commands';

const BIG4_TRAILER = Uint8Array.from([0x4c, 0x32, 0x31, 0x39, 0, 0, 0, 0]);

export const listFiles = async (
  folder: Uri,
  relative = '',
): Promise<{ uri: Uri; relativePath: string; size: number }[]> => {
  const files: { uri: Uri; relativePath: string; size: number }[] = [];

  for (const [name, type] of await workspace.fs.readDirectory(folder)) {
    const uri = Uri.joinPath(folder, name);
    const relativePath = relative ? `${relative}/${name}` : name;

    if (type === FileType.Directory) {
      files.push(...(await listFiles(uri, relativePath)));
    } else if (type === FileType.File) {
      files.push({
        uri,
        relativePath,
        size: (await workspace.fs.stat(uri)).size,
      });
    }
  }

  return files;
};

const packFolder = async (
  folder: Uri,
  archiveModel: ArchiveModel,
): Promise<void> => {
  if (folder.scheme !== 'file') {
    throw new Error(l10n.t('Only a folder on disk can be packed'));
  }

  const target = await window.showSaveDialog({
    defaultUri: Uri.file(`${folder.fsPath}.big`),
    filters: { 'BIG archive': ['big'] },
    saveLabel: l10n.t('Pack'),
  });

  if (!target) {
    return;
  }

  if (archiveModel.isReadOnlyUri(target)) {
    window.showErrorMessage(
      l10n.t('{0} was not packed: {1} is one of the game\'s own archives, which bigFS keeps read-only. Save it under another name or folder, or turn off the bigfs.protectGameArchives setting.', path.basename(target.fsPath), target.fsPath),
    );

    return;
  }

  const count = await window.withProgress(
    {
      location: ProgressLocation.Notification,
      title: l10n.t('Packing {0}', path.basename(target.fsPath)),
    },
    () => packFolderInto(folder, target, isSkippedFromPackage),
  );

  archiveModel.getArchiveByPath(target.fsPath)?.forgetFileStamp();

  if (count) {
    window.showInformationMessage(
      l10n.t('Packed {0} into {1}.', formatCount(count, l10n.t('file'), l10n.t('files')), path.basename(target.fsPath)),
    );
  } else {
    window.showWarningMessage(
      l10n.t('{0} holds no files.', path.basename(folder.fsPath)),
    );
  }
};

export const packFolderInto = async (
  folder: Uri,
  target: Uri,
  skip: (relativePath: string) => boolean = () => false,
): Promise<number> => {
  const files = (await listFiles(folder)).filter(
    (file) => !skip(file.relativePath),
  );

  if (files.length) {
    const entries = new Map<string, BigFileEntry>(
      files.map(({ uri, relativePath, size }) => [
        relativePath.toLowerCase(),
        { name: relativePath, offset: 0, size, pendingFile: uri.fsPath },
      ]),
    );

    await writeArchiveFile(
      target.fsPath,
      { magic: 'BIG4', trailer: BIG4_TRAILER },
      entries,
    );
    recordPackedArchive(target.fsPath);
  }

  return files.length;
};

export const registerModCommands = (archiveModel: ArchiveModel): Disposable[] => [
  registerCommand('bigfs.packFolder', (folder?: Uri) =>
    folder ? packFolder(folder, archiveModel) : undefined,
  ),
];
