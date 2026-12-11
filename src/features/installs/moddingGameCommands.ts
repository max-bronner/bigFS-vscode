import * as vscode from 'vscode';
import type { ArchiveSource } from '../../services/archives/archiveSource';
import { registerCommand } from '../../platform/commands';
import { settings } from '../../platform/settings';

export const registerModdingGameCommands = (context: vscode.ExtensionContext): void => {
  const getTarget = (): vscode.ConfigurationTarget =>
    vscode.workspace.workspaceFolders ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;

  context.subscriptions.push(
    registerCommand('bigfs.setModdingGame', async (row: { source: ArchiveSource }) => {
      const { kind } = row.source;

      if (kind === 'mod') {
        return;
      }
      await settings.moddingGame.update(kind, getTarget());
      await settings.iniGame.update(kind, getTarget());
    }),
    registerCommand('bigfs.clearModdingGame', async () => {
      await settings.moddingGame.update('auto', getTarget());
    }),
  );
};
