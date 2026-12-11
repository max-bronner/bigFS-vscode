import * as vscode from 'vscode';
import { stat, unlink } from 'fs/promises';
import path from 'path';
import { createEmptyArchive } from '../../formats/big/emptyArchive';
import { createArchiveFile } from '../../node/createArchiveFile';
import { WriteRefusedError, toWriteRefusedError } from '../../node/writeRefusedError';
import { showErrorWithActions } from '../../platform/errorActions';
import type { ModTarget } from './modTargets';
import { listWriteTargets, resolveWriteTarget } from './writeTargets';
import type { TargetArchives, WriteTarget, WriteTargetStore } from './writeTargets';

export interface WriteTargetTexts {
  placeholder: string;
  chooseTitle: string;
  newTitle: string;
  describeGone(name: string): string;
}

export const dropUnusedArchive = async (archives: Pick<TargetArchives, 'scanWorkspace'>, store: WriteTargetStore): Promise<void> => {
  const made = store.takeCreated();
  const size = made ? await stat(made).then((stats) => stats.size, () => -1) : -1;

  if (!made || size !== createEmptyArchive().length) {
    return;
  }
  await unlink(made).catch(() => undefined);
  await archives.scanWorkspace();
};

type TargetItem = vscode.QuickPickItem & { target?: ModTarget; action?: 'chooseArchive' | 'newArchive' };

const isOnDisk = (uri: vscode.Uri) =>
  Promise.resolve(vscode.workspace.fs.stat(uri)).then(
    () => true,
    () => false,
  );

const chooseArchive = async (archives: TargetArchives, defaultUri: vscode.Uri | undefined, title: string): Promise<ModTarget | string | undefined> => {
  const [chosen] =
    (await vscode.window.showOpenDialog({
      title,
      defaultUri,
      canSelectFiles: true,
      canSelectFolders: false,
      canSelectMany: false,
      filters: { 'BIG archive': ['big'] },
      openLabel: vscode.l10n.t('Write Here'),
    })) ?? [];

  if (!chosen) {
    return undefined;
  }
  if (!archives.getArchiveByPath(chosen.fsPath)) {
    return vscode.l10n.t(
      '{0} is not among the archives bigFS shows, so the game would not load it as a part of this game. Open the folder holding it as a workspace folder, or pick another.',
      path.basename(chosen.fsPath),
    );
  }
  return { kind: 'archive', fsPath: chosen.fsPath };
};

const createNewArchive = async (
  archives: TargetArchives,
  store: WriteTargetStore,
  folder: vscode.Uri | undefined,
  title: string,
): Promise<ModTarget | string | undefined> => {
  const chosen = await vscode.window.showSaveDialog({
    title,
    defaultUri: folder && vscode.Uri.joinPath(folder, '__mod.big'),
    filters: { 'BIG archive': ['big'] },
    saveLabel: vscode.l10n.t('Create Archive'),
  });

  if (!chosen) {
    return undefined;
  }

  const name = path.basename(chosen.fsPath);

  if (archives.isReadOnlyUri(chosen)) {
    return vscode.l10n.t('{0} is an archive the game ships, which bigFS never writes. Give the new archive another name.', name);
  }
  if (!archives.loadOrder.findSource(chosen)) {
    return vscode.l10n.t('{0} is outside every game and mod folder bigFS knows, so the game would never load it. Put it in the game folder or a mod folder.', name);
  }
  if (await isOnDisk(chosen)) {
    return vscode.l10n.t('{0} is already there. Pick Choose Archive… to write into it, or give the new archive another name.', name);
  }
  try {
    await createArchiveFile(chosen.fsPath);
  } catch (error) {
    const refused = await toWriteRefusedError(error, chosen.fsPath);

    if (refused instanceof WriteRefusedError) {
      void showErrorWithActions(refused.message, refused);
      return refused.message;
    }
    throw refused;
  }
  store.noteCreated(chosen.fsPath);
  await archives.scanWorkspace();
  return archives.getArchiveByPath(chosen.fsPath)
    ? { kind: 'archive', fsPath: chosen.fsPath }
    : vscode.l10n.t('{0} was made, but bigFS does not list it yet. Refresh the archives and choose it again.', name);
};

export const askWriteTarget = async (
  archives: TargetArchives,
  store: WriteTargetStore,
  from: vscode.Uri | undefined,
  texts: WriteTargetTexts,
): Promise<WriteTarget | string | undefined> => {
  const current = resolveWriteTarget(archives, store.get());
  const targets = listWriteTargets(archives, store);
  const items: TargetItem[] = [
    ...targets.map(
      (target, at): TargetItem => ({
        label: `$(${target.kind === 'folder' ? 'folder' : 'file-zip'}) ${path.basename(target.fsPath)}`,
        description: current && at === 0 ? vscode.l10n.t('in use') : undefined,
        detail: target.fsPath,
        target,
      }),
    ),
    { label: vscode.l10n.t('$(file-zip) Choose Archive…'), action: 'chooseArchive' },
    { label: vscode.l10n.t('$(new-file) New Archive…'), action: 'newArchive' },
  ];
  const picked = await vscode.window.showQuickPick(items, {
    title: vscode.l10n.t('Write to'),
    placeHolder: texts.placeholder,
  });

  if (!picked) {
    return undefined;
  }

  const folder = (from && archives.loadOrder.findSource(from)?.baseUri) ?? vscode.workspace.workspaceFolders?.[0]?.uri;
  const chosen =
    picked.target ??
    (picked.action === 'chooseArchive' ? await chooseArchive(archives, folder, texts.chooseTitle) : await createNewArchive(archives, store, folder, texts.newTitle));

  if (typeof chosen !== 'object') {
    return chosen;
  }

  const target = resolveWriteTarget(archives, chosen);

  if (!target) {
    return texts.describeGone(path.basename(chosen.fsPath));
  }
  await store.set(chosen);
  return target;
};
