import type { ExtensionContext } from 'vscode';
import type { Services } from '../../services/createServices';
import { registerCompareVersions } from './compareVersionsCommand';
import { registerCopyToMod } from './copyToMod';
import { registerModCommands } from './modCommands';
import { registerModDiffCommands } from './modDiffCommands';

export const registerMods = (
  context: ExtensionContext,
  { archives, gameView, explorerSelection, iniDocuments }: Services,
): void => {
  context.subscriptions.push(
    registerCopyToMod(archives, explorerSelection, context.workspaceState),
    ...registerModCommands(archives),
  );
  context.subscriptions.push(...registerCompareVersions(archives, gameView));
  registerModDiffCommands(context, gameView, iniDocuments, archives);
};
