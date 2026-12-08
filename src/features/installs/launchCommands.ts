import * as vscode from 'vscode';
import { spawn } from 'child_process';
import path from 'path';
import { describeError } from '../../core/errors';
import { planLaunch } from '../../node/launchPlan';
import { registerCommand } from '../../platform/commands';
import { onDidChangeSetting, settings } from '../../platform/settings';

type Target = vscode.Uri | { resourceUri?: vscode.Uri } | undefined;

const askExecutable = async (): Promise<string | undefined> => {
  const picked = await vscode.window.showOpenDialog({
    canSelectFiles: true,
    canSelectMany: false,
    openLabel: vscode.l10n.t('Use This Game'),
    title: vscode.l10n.t('The game to launch, e.g. lotrbfme2ep1.exe or lotrbfme2.exe'),
    filters:
      process.platform === 'win32'
        ? { Programs: ['exe'] }
        : { 'All files': ['*'] },
  });

  if (!picked?.[0]) {
    return undefined;
  }
  await settings.gameExecutable.update(
    picked[0].fsPath,
    vscode.ConfigurationTarget.Global,
  );
  return picked[0].fsPath;
};

const findModFolder = async (target: Target): Promise<string | undefined> => {
  const uri = target instanceof vscode.Uri ? target : target?.resourceUri;

  if (uri?.scheme === 'file') {
    const stat = await vscode.workspace.fs.stat(uri);

    return stat.type & vscode.FileType.Directory
      ? uri.fsPath
      : path.dirname(uri.fsPath);
  }

  const folders = (vscode.workspace.workspaceFolders ?? []).filter(
    (folder) => folder.uri.scheme === 'file',
  );

  if (folders.length === 1) {
    return folders[0].uri.fsPath;
  }

  const picked = await vscode.window.showWorkspaceFolderPick({
    placeHolder: vscode.l10n.t('The mod folder to launch'),
  });

  return picked?.uri.fsPath;
};

const launch = async (target: Target): Promise<void> => {
  const executable = settings.gameExecutable.get() || (await askExecutable());

  if (!executable) {
    return;
  }

  const modFolder = await findModFolder(target);

  if (!modFolder) {
    return;
  }

  await vscode.commands.executeCommand('workbench.action.files.saveAll');

  const plan = planLaunch(
    executable,
    modFolder,
    settings.gameArguments.get(),
  );

  await new Promise<void>((resolve, reject) => {
    const child = spawn(plan.command, plan.args, {
      cwd: plan.cwd,
      detached: true,
      stdio: 'ignore',
    });

    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
  void vscode.window.setStatusBarMessage(
    vscode.l10n.t('Started {0} with {1}', path.basename(executable), path.basename(modFolder)),
    5000,
  );
};

export const registerLaunchCommands = (
  context: vscode.ExtensionContext,
): void => {
  const button = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Left,
    10,
  );

  button.text = vscode.l10n.t('$(play) Run mod');
  button.tooltip = vscode.l10n.t('Launch the game with this workspace as its -mod folder');
  button.command = 'bigfs.launchGame';

  const showButton = () => {
    if (settings.gameExecutable.get()) {
      button.show();
    } else {
      button.hide();
    }
  };

  showButton();
  context.subscriptions.push(
    button,
    onDidChangeSetting([settings.gameExecutable], showButton),
    registerCommand('bigfs.launchGame', async (target: Target) => {
      try {
        await launch(target);
      } catch (error) {
        void vscode.window.showErrorMessage(
          vscode.l10n.t('Could not start the game: {0}', describeError(error)),
        );
      }
    }),
  );
};
