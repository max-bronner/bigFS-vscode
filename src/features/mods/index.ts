import type { ExtensionContext } from 'vscode';
import type { Services } from '../../services/createServices';
import { useOutputStore } from '../../services/archives/packagedOutputs';
import { registerCompareVersions } from './compareVersionsCommand';
import { registerCopyToMod } from './copyToMod';
import { registerModChangesView } from './modChangesView';
import { registerModCommands } from './modCommands';
import { registerPackageMod } from './packageModCommand';

export const registerMods = (
  context: ExtensionContext,
  { archives, gameView, explorerSelection, iniDocuments }: Services,
): void => {
  useOutputStore(context.globalState);
  context.subscriptions.push(
    registerCopyToMod(archives, explorerSelection, context.workspaceState),
    ...registerModCommands(archives),
    ...registerCompareVersions(archives, gameView),
    ...registerModChangesView(archives, gameView, iniDocuments),
    registerPackageMod(iniDocuments, archives),
  );
};
