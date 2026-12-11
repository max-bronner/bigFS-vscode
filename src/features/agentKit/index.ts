import type { ExtensionContext } from 'vscode';
import type { Services } from '../../services/createServices';
import { registerCommand } from '../../platform/commands';
import { setContextKey } from '../../platform/contextKeys';
import { holdsGameData } from './holdsGameData';
import { setUpAgentKit } from './setUpAgentKit';

export const registerAgentKit = (context: ExtensionContext, services: Services): void => {
  const { archives, log } = services;
  const updateGameData = () =>
    archives
      .whenReady()
      .then(() => holdsGameData(archives.getSources()))
      .then((holds) => setContextKey('hasGameData', holds))
      .catch((error: unknown) => log.error('Failed to tell whether the workspace holds game data', error));

  context.subscriptions.push(
    registerCommand('bigfs.setUpAgentKit', () => setUpAgentKit(services, context.extensionUri)),
    archives.onDidScan(updateGameData),
  );
  void updateGameData();
};
