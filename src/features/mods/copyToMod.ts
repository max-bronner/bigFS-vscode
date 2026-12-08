import path from 'path';
import { FileType, Uri, commands, window, workspace, l10n } from 'vscode';
import type { Disposable, Memento, QuickPickItem } from 'vscode';
import { formatCount } from '../../core/messages';
import { SCHEME } from '../../constants';
import { isSkippedFromPackage } from '../../node/modPackage';
import { registerCommand } from '../../platform/commands';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import type { ExplorerRow } from '../../services/archives/explorerRow';
import type { ExplorerSelection } from '../../services/archives/explorerSelection';
import { dropRepeatedCopies, listLooseCopies, listRowCopies } from '../../services/archives/modCopies';
import type { ModCopy } from '../../services/archives/modCopies';
import { writeModCopies } from '../../services/archives/writeModCopies';
import { listFiles } from './modCommands';
import { listWorkspaceModTargets } from '../../services/archives/listWorkspaceModTargets';
import type { ModTarget } from '../../services/archives/modTargets';

const LAST_TARGET_KEY = 'bigfs.copyToMod.lastTarget';

type CopyArgument = Uri | ExplorerRow;

const isUri = (argument: CopyArgument): argument is Uri => argument instanceof Uri;

const listDiskFiles = async (uri: Uri): Promise<Uri[]> => {
  const { type } = await workspace.fs.stat(uri);

  if (type & FileType.Directory) {
    return (await listFiles(uri))
      .filter(({ relativePath }) => !isSkippedFromPackage(relativePath))
      .map((file) => file.uri);
  }

  return [uri];
};

const gatherCopies = async (
  archiveModel: ArchiveModel,
  targets: readonly CopyArgument[],
): Promise<ModCopy[]> => {
  const rows: ExplorerRow[] = [];
  const diskFiles: Uri[] = [];

  for (const target of targets) {
    if (!isUri(target)) {
      rows.push(target);
    } else if (target.scheme === SCHEME) {
      const node = await archiveModel.resolveNode(target);

      if (node) {
        rows.push(node);
      }
    } else if (target.scheme === 'file') {
      diskFiles.push(...(await listDiskFiles(target)));
    }
  }

  const { copies, outside } = listLooseCopies(archiveModel.loadOrder, diskFiles);

  if (outside.length) {
    throw new Error(
      l10n.t('{0} is not in a game or mod folder bigFS knows, so it has no game path to keep in the mod. Nothing was copied. Open the game or mod folder it belongs to as a workspace folder and copy it again.', path.basename(outside[0].fsPath)),
    );
  }

  return dropRepeatedCopies([...listRowCopies(rows), ...copies]);
};

type TargetItem = QuickPickItem & { target?: ModTarget };

const toTargetItem = (target: ModTarget, isLast: boolean): TargetItem => ({
  label: `$(${target.kind === 'folder' ? 'folder' : 'file-zip'}) ${path.basename(target.fsPath)}`,
  description: isLast ? l10n.t('last used') : undefined,
  detail: target.fsPath,
  target,
});

const askTarget = async (
  archiveModel: ArchiveModel,
  state: Memento,
): Promise<ModTarget | undefined> => {
  const remembered = state.get<ModTarget>(LAST_TARGET_KEY);
  const last =
    remembered &&
    (await Promise.resolve(workspace.fs.stat(Uri.file(remembered.fsPath))).then(
      () => remembered,
      () => undefined,
    ));
  const targets = listWorkspaceModTargets(archiveModel, last);
  const chooseFolder: TargetItem = { label: l10n.t('$(folder-opened) Choose Folder…') };
  const chooseArchive: TargetItem = { label: l10n.t('$(file-zip) Choose Archive…') };
  const picked = await window.showQuickPick<TargetItem>(
    [
      ...targets.map((target, index) => toTargetItem(target, !!last && index === 0)),
      chooseFolder,
      chooseArchive,
    ],
    { title: l10n.t('Copy to Mod'), placeHolder: l10n.t('The mod folder or archive the files are copied into') },
  );

  if (!picked) {
    return undefined;
  }
  if (picked.target) {
    return picked.target;
  }

  const isFolder = picked === chooseFolder;
  const [chosen] =
    (await window.showOpenDialog({
      canSelectFiles: !isFolder,
      canSelectFolders: isFolder,
      filters: isFolder ? undefined : { 'BIG archive': ['big'] },
      defaultUri: workspace.workspaceFolders?.[0]?.uri,
      openLabel: l10n.t('Copy Here'),
      title: isFolder ? l10n.t('Folder of the mod the files are copied into') : l10n.t('Archive of the mod the files are copied into'),
    })) ?? [];

  return chosen && { kind: isFolder ? 'folder' : 'archive', fsPath: chosen.fsPath };
};

const confirmReplace = async (existing: readonly string[]): Promise<boolean> =>
  !existing.length ||
  (await window.showWarningMessage(
    l10n.t('{0} already in the mod will be replaced.', formatCount(existing.length, l10n.t('file'), l10n.t('files'))),
    { modal: true, detail: existing.slice(0, 10).join('\n') },
    l10n.t('Replace'),
  )) === l10n.t('Replace');

const copyToMod = async (
  archiveModel: ArchiveModel,
  state: Memento,
  targets: readonly CopyArgument[],
): Promise<void> => {
  const copies = await gatherCopies(archiveModel, targets);

  if (!copies.length) {
    void window.showInformationMessage(l10n.t('There are no files to copy in the selection.'));
    return;
  }

  const target = await askTarget(archiveModel, state);

  if (!target) {
    return;
  }

  const written = await writeModCopies(archiveModel, copies, target, confirmReplace);

  if (!written) {
    return;
  }

  await state.update(LAST_TARGET_KEY, target);
  void window.showInformationMessage(
    l10n.t('Copied {0} into {1}.', formatCount(written.length, l10n.t('file'), l10n.t('files')), path.basename(target.fsPath)),
  );

  if (written.length === 1) {
    await commands.executeCommand('vscode.open', written[0]);
  }
};

export const registerCopyToMod = (
  archiveModel: ArchiveModel,
  explorerSelection: ExplorerSelection,
  state: Memento,
): Disposable =>
  registerCommand(
    'bigfs.overrideInFolder',
    (target?: CopyArgument, selection?: CopyArgument[]) => {
      const targets = selection?.length
        ? selection
        : target
          ? [target]
          : [...explorerSelection.rows];

      return targets.length ? copyToMod(archiveModel, state, targets) : undefined;
    },
  );
