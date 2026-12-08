import { FileType, Uri, window, workspace, l10n } from 'vscode';
import path from 'path';
import { formatCount } from '../../core/messages';
import { getAvailableName } from '../../core/paths';
import {
  askForTransferConflict,
  confirmDelete,
  resolveConflicts,
} from '../../platform/dialogs';
import {
  findPathClashes,
  getMoveRefusal,
  validateEntryPath,
} from '../../core/entryName';
import { findConflicts, planTransfer } from '../../core/transferPlan';
import { refuseDirtyEditors } from './dirtyEditors';
import { findChild, getTopLevelNodes, isArchiveRoot } from '../../services/archives/virtualTree';
import type { VirtualNode } from '../../services/archives/virtualNode';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import type { ImportedFile } from '../../services/archives/archiveOperations';
import type { ConflictChoice } from '../../core/transferPlan';

export const getTargetDirectory = (
  node: VirtualNode,
): VirtualNode | undefined =>
  node.type === FileType.Directory ? node : node.parent;

const canMoveInto = (source: VirtualNode, target: VirtualNode): boolean =>
  !getMoveRefusal(source.entryPath, target.entryPath);

const getSourcesInArchive = (
  sources: readonly VirtualNode[],
  targetDirectory: VirtualNode,
  operation: string,
): VirtualNode[] => {
  const topLevelSources = getTopLevelNodes(sources);

  const sourcesInArchive = topLevelSources.filter(
    (source) => source.archive === targetDirectory.archive,
  );

  if (sourcesInArchive.length < topLevelSources.length) {
    window.showWarningMessage(
      l10n.t(
        'Entries can only be {0} inside the archive they belong to.',
        ({ moved: l10n.t('moved'), copied: l10n.t('copied') } as Record<string, string>)[operation] ?? operation,
      ),
    );
  }

  return sourcesInArchive;
};

const refuseReadOnly = (
  archiveModel: ArchiveModel,
  nodes: readonly VirtualNode[],
): boolean => {
  if (!nodes.some((node) => archiveModel.isReadOnly(node.archive))) {
    return false;
  }

  window.showWarningMessage(
    l10n.t('The game\'s own archives are read-only. Put your change in your mod\'s archive, or turn off the bigfs.protectGameArchives setting.'),
  );

  return true;
};

export const moveNodes = async (
  archiveModel: ArchiveModel,
  sources: readonly VirtualNode[],
  targetDirectory: VirtualNode,
): Promise<number> => {
  if (refuseReadOnly(archiveModel, [targetDirectory])) {
    return 0;
  }

  const sourcesInArchive = getSourcesInArchive(
    sources,
    targetDirectory,
    'moved',
  );

  const movableSources = sourcesInArchive.filter((source) =>
    canMoveInto(source, targetDirectory),
  );

  if (refuseDirtyEditors(movableSources, 'move')) {
    return 0;
  }

  const hasNodeConflict = (node: VirtualNode) =>
    Boolean(findChild(targetDirectory, node.name));

  const acceptedNodes = await resolveConflicts(movableSources, hasNodeConflict);

  if (!acceptedNodes.length) {
    return 0;
  }

  await archiveModel.moveNodes(acceptedNodes, targetDirectory);

  return acceptedNodes.length;
};

export const copyNodes = async (
  archiveModel: ArchiveModel,
  sources: readonly VirtualNode[],
  targetDirectory: VirtualNode,
): Promise<number> => {
  if (refuseReadOnly(archiveModel, [targetDirectory])) {
    return 0;
  }

  const sourcesInArchive = getSourcesInArchive(
    sources,
    targetDirectory,
    'copied',
  );

  if (!sourcesInArchive.length) {
    return 0;
  }

  const takenNames = Array.from(
    targetDirectory.children?.values() ?? [],
    (child) => child.name,
  );
  const copies: { source: VirtualNode; targetName: string }[] = [];

  for (const source of sourcesInArchive) {
    const targetName = getAvailableName(takenNames, source.name);

    takenNames.push(targetName);
    copies.push({ source, targetName });
  }

  await archiveModel.copyNodes(copies, targetDirectory);

  return copies.length;
};

export const deleteNodes = async (
  archiveModel: ArchiveModel,
  nodes: readonly VirtualNode[],
): Promise<number> => {
  const topLevelNodes = getTopLevelNodes(nodes);

  if (
    !topLevelNodes.length ||
    refuseReadOnly(archiveModel, topLevelNodes) ||
    refuseDirtyEditors(topLevelNodes, 'delete')
  ) {
    return 0;
  }

  const confirmed = await confirmDelete(topLevelNodes.map((node) => node.name));

  if (!confirmed) {
    return 0;
  }

  await archiveModel.deleteNodes(topLevelNodes);

  return topLevelNodes.length;
};

const readFilesFromDisk = async (sourceUris: Uri[]): Promise<ImportedFile[]> => {
  const files: ImportedFile[] = [];

  const read = async (uri: Uri, parentPath: string): Promise<void> => {
    const name = path.posix.basename(uri.path);
    const relativePath = parentPath ? `${parentPath}/${name}` : name;
    const { type, size } = await workspace.fs.stat(uri);

    if (type === FileType.File) {
      if (uri.scheme === 'file') {
        files.push({ name: relativePath, size, sourcePath: uri.fsPath });
      } else {
        const content = await workspace.fs.readFile(uri);

        files.push({ name: relativePath, size: content.length, content });
      }

      return;
    }

    if (type !== FileType.Directory) {
      return;
    }

    const children = await workspace.fs.readDirectory(uri);

    for (const [childName] of children) {
      await read(Uri.joinPath(uri, childName), relativePath);
    }
  };

  for (const uri of sourceUris) {
    await read(uri, '');
  }

  return files;
};

const keepAddableFiles = (
  files: readonly ImportedFile[],
  existingFiles: readonly string[],
): ImportedFile[] => {
  const problems = new Map<ImportedFile, string>();

  for (const file of files) {
    const reason = validateEntryPath(file.name);

    if (reason) {
      problems.set(file, reason);
    }
  }

  const valid = files.filter((file) => !problems.has(file));

  for (const { index, reason } of findPathClashes(
    valid.map((file) => file.name),
    existingFiles,
  )) {
    problems.set(valid[index], reason);
  }

  if (problems.size) {
    const [[first, reason]] = problems;

    window.showWarningMessage(
      l10n.t('{0} could not be added, for example {1}: {2}', formatCount(problems.size, l10n.t('file'), l10n.t('files')), first.name, reason),
    );
  }

  return files.filter((file) => !problems.has(file));
};

export const importFromDisk = async (
  archiveModel: ArchiveModel,
  sourceUris: Uri[],
  targetDirectory: VirtualNode,
): Promise<number> => {
  if (refuseReadOnly(archiveModel, [targetDirectory])) {
    return 0;
  }

  const content = archiveModel.getDirectoryContent(targetDirectory);
  const files = keepAddableFiles(
    await readFilesFromDisk(sourceUris),
    content.files,
  );
  const conflicts = findConflicts(
    files.map((file) => ({ path: file.name })),
    content,
  );
  let choice: ConflictChoice = 'replace';

  if (conflicts.length) {
    const answer = await askForTransferConflict(
      conflicts.map((conflict) => conflict.path),
    );

    if (!answer) {
      return 0;
    }

    choice = answer;
  }

  const plan = planTransfer(
    files.map((file) => ({ path: file.name, file })),
    content,
    choice,
  );

  if (!plan.length) {
    return 0;
  }

  await archiveModel.addFiles(
    targetDirectory,
    plan.map(({ item, targetPath }) => ({ ...item.file, name: targetPath })),
  );

  return plan.length;
};

export interface TransferOutcome {
  transferred: number;
  moved: boolean;
}

export const transferNodes = async (
  archiveModel: ArchiveModel,
  sources: readonly VirtualNode[],
  targetDirectory: VirtualNode,
  operation: 'copy' | 'move',
): Promise<TransferOutcome> => {
  if (refuseReadOnly(archiveModel, [targetDirectory])) {
    return { transferred: 0, moved: false };
  }

  const movable = getTopLevelNodes(sources).filter(
    (source) =>
      !isArchiveRoot(source) &&
      !(
        operation === 'move' &&
        source.archive === targetDirectory.archive &&
        !canMoveInto(source, targetDirectory)
      ),
  );

  if (
    movable.every(
      (source) => source.archive === targetDirectory.archive && source.parent,
    )
  ) {
    const count = await (operation === 'move' ? moveNodes : copyNodes)(
      archiveModel,
      movable,
      targetDirectory,
    );

    return { transferred: count, moved: operation === 'move' && count > 0 };
  }

  if (!movable.length) {
    return { transferred: 0, moved: false };
  }

  if (operation === 'move' && refuseDirtyEditors(movable, 'move')) {
    return { transferred: 0, moved: false };
  }

  const { transferred, removed } = await archiveModel.transferNodes(
    movable,
    targetDirectory,
    operation === 'move',
    askForTransferConflict,
  );

  return { transferred, moved: operation === 'move' && removed > 0 };
};
