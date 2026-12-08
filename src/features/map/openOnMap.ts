import * as vscode from 'vscode';
import { registerCommand } from '../../platform/commands';
import { settings } from '../../platform/settings';
import type { EntryLocator } from '../../services/entryLocator';
import type { SageIniIndex } from '../../services/ini/sageIniIndex';
import type { PlaygroundRequest } from '../../webview/map/protocol';
import type { MapEditorProvider } from './mapEditorProvider';

export interface OpenOnMapArguments extends PlaygroundRequest {
  near?: vscode.Uri;
}

export const isDiskPath = (path: string) => /^([a-z]:[\\/]|\\\\|\/)/i.test(path);

export const findPlaygroundMap = async (
  path: string,
  near: vscode.Uri,
  locator: EntryLocator,
): Promise<vscode.Uri | undefined> => {
  if (isDiskPath(path)) {
    const uri = vscode.Uri.file(path);

    return vscode.workspace.fs.stat(uri).then(
      () => uri,
      () => undefined,
    );
  }
  return locator.findUri(path, near);
};

const pickRequest = async (index: SageIniIndex): Promise<OpenOnMapArguments | undefined> => {
  await index.whenReady();

  const objects = [...new Set(['Object', 'ChildObject', 'ObjectReskin'].flatMap((keyword) => index.getNames(keyword)))].sort();
  const effects = [...new Set(index.getNames('FXList'))].sort();
  const picked = await vscode.window.showQuickPick(
    [
      ...objects.map((name) => ({ label: name, description: vscode.l10n.t('object'), template: name })),
      ...effects.map((name) => ({ label: name, description: vscode.l10n.t('FX list'), effect: { name, list: true } })),
    ],
    { placeHolder: vscode.l10n.t('An object to place or an FX list to fire on the playground map'), matchOnDescription: true },
  );

  return picked && ('template' in picked ? { template: picked.template } : { effect: picked.effect });
};

export const registerOpenOnMap = (
  provider: MapEditorProvider,
  locator: EntryLocator,
  index: SageIniIndex,
): vscode.Disposable =>
  registerCommand('bigfs.openOnMap', async (given?: OpenOnMapArguments) => {
    const request = given?.template || given?.effect ? given : await pickRequest(index);

    if (!request) {
      return;
    }

    const path = settings.playgroundMap.get().trim() || settings.playgroundMap.defaultValue;
    const near = request.near ?? vscode.workspace.workspaceFolders?.[0]?.uri ?? vscode.Uri.file('/');
    const uri = await findPlaygroundMap(path, near, locator);

    if (!uri) {
      void vscode.window.showWarningMessage(
        vscode.l10n.t('The playground map "{0}" is not in the game view. Set bigfs.playground.map to a map an archive or folder holds.', path),
      );
      return;
    }
    await provider.openPlayground(uri, {
      ...(request.template ? { template: String(request.template) } : {}),
      ...(request.effect?.name ? { effect: { name: String(request.effect.name), list: request.effect.list !== false } } : {}),
    });
  });
