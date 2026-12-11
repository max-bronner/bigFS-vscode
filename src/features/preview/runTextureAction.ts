import type { Uri } from 'vscode';
import { l10n } from '../../core/l10n';
import type { TextureAction } from '../../webview/preview/protocol';

export interface TextureActionHost {
  findTextureUri(name: string): Promise<Uri | undefined>;
  executeCommand(command: string, ...args: unknown[]): Thenable<unknown>;
  showError(message: string): void;
}

export const runTextureAction = async (
  action: TextureAction,
  name: string,
  model: Uri,
  host: TextureActionHost,
): Promise<void> => {
  const uri = await host.findTextureUri(name);

  if (!uri && action === 'normalMap') {
    await host.executeCommand('bigfs.modelNormalMap', model, name);
    return;
  }
  if (!uri) {
    host.showError(l10n.t('{0} is not in any archive or folder', name));
    return;
  }
  switch (action) {
    case 'editImage':
      await host.executeCommand('bigfs.editImage', uri);
      return;
    case 'normalMap':
      await host.executeCommand('bigfs.modelNormalMap', model, uri);
      return;
    case 'upscale':
      await host.executeCommand('bigfs.upscaleTextures', uri);
      return;
  }
};
