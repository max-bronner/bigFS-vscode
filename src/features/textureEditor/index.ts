import * as vscode from 'vscode';
import { registerCommand } from '../../platform/commands';
import { toUri } from '../../services/archives/commandTarget';
import type { Services } from '../../services/createServices';
import { EDITABLE_TEXTURE_FILE } from '../../game/textureEditing/decodeEditableTexture';
import { openTextureEditor } from './openTextureEditor';
import type { TextureEditorOptions, TextureEditors } from './openTextureEditor';

const pickTexture = async (): Promise<vscode.Uri | undefined> => {
  const [picked] =
    (await vscode.window.showOpenDialog({
      title: vscode.l10n.t('Terrain Texture to Edit'),
      canSelectMany: false,
      filters: { [vscode.l10n.t('Textures')]: ['tga', 'dds', 'png'] },
      openLabel: vscode.l10n.t('Edit'),
    })) ?? [];

  return picked;
};

export const registerTextureEditor = (context: vscode.ExtensionContext, services: Services): void => {
  const editors: TextureEditors = new Map();

  context.subscriptions.push(
    registerCommand('bigfs.editTexture', async (target?: unknown, _selected?: unknown, options?: TextureEditorOptions) => {
      const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
      const active = input instanceof vscode.TabInputCustom || input instanceof vscode.TabInputText ? input.uri : undefined;
      const uri = toUri(target) ?? (active && EDITABLE_TEXTURE_FILE.test(active.path) ? active : await pickTexture());

      if (!uri) {
        return;
      }
      if (!EDITABLE_TEXTURE_FILE.test(uri.path)) {
        void vscode.window.showInformationMessage(vscode.l10n.t('The texture editor works on a TGA, DDS or PNG file.'));
        return;
      }
      await openTextureEditor(context, services, uri, editors, options);
    }),
  );
};
