import * as vscode from 'vscode';
import { isInstallFolder } from '../../game/install/installLayers';
import { planMapCopy } from './mapCopyPlan';

export type IsReadOnlyUri = (uri: vscode.Uri) => boolean;

const MAX_INSTALL_DEPTH = 16;

export const isInInstall = async (folder: vscode.Uri): Promise<boolean> => {
  let at = folder;

  for (let depth = 0; depth < MAX_INSTALL_DEPTH; depth++) {
    const names = await vscode.workspace.fs.readDirectory(at).then(
      (entries) => entries.map(([name]) => name),
      () => [],
    );

    if (isInstallFolder(names)) {
      return true;
    }

    const parent = vscode.Uri.joinPath(at, '..');

    if (parent.path === at.path) {
      return false;
    }
    at = parent;
  }
  return false;
};

const pickFolder = async (isReadOnlyUri: IsReadOnlyUri): Promise<vscode.WorkspaceFolder | undefined> => {
  const folders = (vscode.workspace.workspaceFolders ?? []).filter((folder) => folder.uri.scheme === 'file');
  const writable = folders.filter((folder) => !isReadOnlyUri(folder.uri));

  if (!folders.length) {
    void vscode.window.showErrorMessage(vscode.l10n.t('Open a workspace folder to copy the map into.'));
    return undefined;
  }
  if (!writable.length) {
    void vscode.window.showErrorMessage(
      vscode.l10n.t('Every workspace folder is part of a game install, which bigFS never writes to. Add a folder of your own to copy the map into.'),
    );
    return undefined;
  }
  if (writable.length === 1) {
    return writable[0];
  }

  const picked = await vscode.window.showQuickPick(
    writable.map((folder) => ({ label: folder.name, description: folder.uri.fsPath, folder })),
    { placeHolder: vscode.l10n.t('The workspace folder to copy the map into') },
  );

  return picked?.folder;
};

export const copyMapToWorkspace = async (
  source: vscode.Uri,
  viewType: string,
  isReadOnlyUri: IsReadOnlyUri,
): Promise<vscode.Uri | undefined> => {
  const folder = await pickFolder(isReadOnlyUri);

  if (!folder) {
    return undefined;
  }

  const plan = planMapCopy(source.path, {
    name: folder.name,
    isReadOnly: isReadOnlyUri(folder.uri) || (await isInInstall(folder.uri)),
  });

  if (plan.kind === 'refused') {
    void vscode.window.showErrorMessage(plan.reason);
    return undefined;
  }

  const target = vscode.Uri.joinPath(folder.uri, ...plan.relativePath.split('/'));

  if (isReadOnlyUri(target) || (await isInInstall(vscode.Uri.joinPath(target, '..')))) {
    void vscode.window.showErrorMessage(
      vscode.l10n.t('{0} would land in a game install, which bigFS never writes to. Copy the map into another workspace folder.', plan.relativePath),
    );
    return undefined;
  }

  const exists = await vscode.workspace.fs.stat(target).then(
    () => true,
    () => false,
  );

  if (exists) {
    const choice = await vscode.window.showWarningMessage(
      vscode.l10n.t('{0} is already in {1}.', plan.relativePath, folder.name),
      { modal: true },
      vscode.l10n.t('Replace'),
      vscode.l10n.t('Open It'),
    );

    if (choice === vscode.l10n.t('Open It')) {
      await vscode.commands.executeCommand('vscode.openWith', target, viewType);
      return target;
    }
    if (choice !== vscode.l10n.t('Replace')) {
      return undefined;
    }
  }

  const bytes = await vscode.workspace.fs.readFile(source);

  await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(target, '..'));
  await vscode.workspace.fs.writeFile(target, bytes);
  await vscode.commands.executeCommand('vscode.openWith', target, viewType);
  return target;
};
