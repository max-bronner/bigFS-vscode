import * as vscode from 'vscode';
import { SCHEME } from '../../constants';
import { registerCommand } from '../../platform/commands';
import { settings } from '../../platform/settings';
import { findMachineInstalls } from '../../node/installDiscovery';
import type { FoundInstall } from '../../node/installDiscovery';

const OFFERED_KEY = `${SCHEME}.installsOffered`;

interface InstallItem extends vscode.QuickPickItem {
  install: FoundInstall;
}

const detect = (fresh = false): Promise<FoundInstall[]> =>
  findMachineInstalls({ fresh }).catch(() => []);

const pick = async (installs: FoundInstall[]): Promise<void> => {
  const items: InstallItem[] = installs.map((install) => ({
    label: install.game.title,
    description: install.folder,
    detail:
      install.game.id === 'rotwk' &&
      installs.some(({ game }) => game.id === 'bfme2')
        ? vscode.l10n.t('Also sets the BFME II install found as the game beneath it')
        : undefined,
    install,
  }));

  const picked = await vscode.window.showQuickPick(items, {
    title: vscode.l10n.t('Game installs found: use one as the base game'),
    placeHolder:
      vscode.l10n.t('The folder becomes bigfs.baseGameFolder; it is never written to'),
    ignoreFocusOut: true,
  });

  if (!picked) {
    return;
  }

  const target = vscode.ConfigurationTarget.Global;

  await settings.baseGameFolder.update(picked.install.folder, target);

  const underlying =
    picked.install.game.id === 'rotwk'
      ? installs.find(({ game }) => game.id === 'bfme2')
      : undefined;

  if (underlying) {
    await settings.underlyingGameFolder.update(underlying.folder, target);
  }
};

export const registerInstallDetectCommands = (
  context: vscode.ExtensionContext,
  whenReady: Promise<void>,
): void => {
  const isUnset = (): boolean =>
    !settings.baseGameFolder.get().trim() &&
    !settings.underlyingGameFolder.get().trim();

  context.subscriptions.push(
    registerCommand('bigfs.findGameInstalls', async () => {
      const installs = await detect(true);

      if (!installs.length) {
        void vscode.window.showInformationMessage(
          vscode.l10n.t('No game install was found. Set bigfs.baseGameFolder to its folder.'),
        );
        return;
      }

      await pick(installs);
    }),
  );

  void whenReady
    .then(async () => {
      if (!isUnset() || context.globalState.get<boolean>(OFFERED_KEY)) {
        return;
      }

      const installs = await detect();

      if (!installs.length) {
        return;
      }

      await context.globalState.update(OFFERED_KEY, true);
      await pick(installs);
    })
    .catch(() => undefined);
};
