import * as vscode from 'vscode';
import { createToolRegistry } from '../../core/toolRegistry';
import { buildW3dScene } from '../../formats/w3d/w3dScene';
import type { ModelScene } from '../../formats/w3d/w3dScene';
import { decodePng } from '../../node/png';
import type { EntryLocator } from '../entryLocator';

export type EffectModel = { name: string; scene: ModelScene } | undefined;

export const pickEffectModel = async (locator: EntryLocator, near: vscode.Uri): Promise<EffectModel | 'cancelled'> => {
  const names = await locator.findNames((name) => name.endsWith('.w3d') && !name.endsWith('_skl.w3d'), '**/*.w3d', near);
  const picked = await vscode.window.showQuickPick(
    [{ label: vscode.l10n.t('No model'), name: undefined }, ...names.map((name) => ({ label: name, name }))],
    { placeHolder: vscode.l10n.t('A model to show the effect on, at one of its bones') },
  );

  if (!picked) {
    return 'cancelled';
  }
  if (!picked.name) {
    return undefined;
  }
  const bytes = await locator.read(picked.name, near);

  if (!bytes) {
    throw new Error(vscode.l10n.t('{0} could not be read', picked.name));
  }
  return { name: picked.name, scene: await buildW3dScene(bytes, (fileName) => locator.read(fileName, near), createToolRegistry(), decodePng) };
};
