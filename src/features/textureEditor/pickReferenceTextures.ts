import path from 'path';
import * as vscode from 'vscode';
import { EDITABLE_TEXTURE_FILE } from '../../game/textureEditing/decodeEditableTexture';

const MAX_LISTED = 500;

const listSiblingTextures = async (uri: vscode.Uri): Promise<vscode.Uri[]> => {
  const folder = vscode.Uri.joinPath(uri, '..');

  try {
    const entries = await vscode.workspace.fs.readDirectory(folder);

    return entries
      .filter(([name, type]) => type === vscode.FileType.File && EDITABLE_TEXTURE_FILE.test(name) && name.toLowerCase() !== path.posix.basename(uri.path).toLowerCase())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(0, MAX_LISTED)
      .map(([name]) => vscode.Uri.joinPath(folder, name));
  } catch {
    return [];
  }
};

export const pickReferenceTextures = async (edited: vscode.Uri): Promise<vscode.Uri[]> => {
  const siblings = await listSiblingTextures(edited);
  const browse: vscode.QuickPickItem = { label: vscode.l10n.t('$(folder-opened) Browse…'), alwaysShow: true };
  const items: (vscode.QuickPickItem & { uri?: vscode.Uri })[] = [
    browse,
    ...siblings.map((uri) => ({ label: path.posix.basename(uri.path), uri })),
  ];
  const picked = await vscode.window.showQuickPick(items, {
    canPickMany: true,
    title: vscode.l10n.t('Reference Textures'),
    placeHolder: vscode.l10n.t('The textures this one should sit beside: their colours are matched to, and the Blend view shows them meeting it'),
  });

  if (!picked?.length) {
    return [];
  }
  const chosen = picked.flatMap((item) => (item.uri ? [item.uri] : []));

  if (picked.includes(browse)) {
    const files = await vscode.window.showOpenDialog({
      canSelectMany: true,
      filters: { [vscode.l10n.t('Textures')]: ['tga', 'dds', 'png'] },
      title: vscode.l10n.t('Reference Textures'),
    });

    chosen.push(...(files ?? []));
  }
  return chosen;
};
