import * as vscode from 'vscode';
import { MAX_PALETTE_TEXT, formatMapPalettes, parseMapPalettes, readMapPalettes, toStoredPalettes } from '../../game/mapbrush/mapPalette';
import type { MapPalette } from '../../game/mapbrush/mapPalette';

export const PALETTES_KEY = 'bigfs.map.palettes';

const MAX_IMPORT_FILES = 20;

export const readStoredPalettes = (state: vscode.Memento): { palettes: MapPalette[]; error?: string } => {
  const stored = state.get<unknown>(PALETTES_KEY);

  if (stored === undefined) {
    return { palettes: [] };
  }

  const read = readMapPalettes(stored);

  return 'error' in read ? { palettes: [], error: read.error } : read;
};

export const storePalettes = async (state: vscode.Memento, value: unknown): Promise<MapPalette[]> => {
  const read = readMapPalettes(Array.isArray(value) ? value : []);

  if ('error' in read) {
    throw new Error(read.error);
  }
  await state.update(PALETTES_KEY, toStoredPalettes(read.palettes));
  return read.palettes;
};

export const importPalettes = async (state: vscode.Memento): Promise<MapPalette[] | undefined> => {
  const uris = await vscode.window.showOpenDialog({
    canSelectMany: true,
    filters: { 'Palette JSON': ['json'] },
    openLabel: vscode.l10n.t('Import palettes'),
    title: vscode.l10n.t('Import map palettes'),
  });

  if (!uris?.length) {
    return undefined;
  }

  const palettes = readStoredPalettes(state).palettes;

  for (const uri of uris.slice(0, MAX_IMPORT_FILES)) {
    const stat = await vscode.workspace.fs.stat(uri);

    if (stat.size > MAX_PALETTE_TEXT) {
      throw new Error(vscode.l10n.t('{0}: palette JSON is read up to {1} KB', String(uri.path.split('/').pop()), MAX_PALETTE_TEXT / 1024));
    }

    const read = parseMapPalettes(new TextDecoder().decode(await vscode.workspace.fs.readFile(uri)));

    if ('error' in read) {
      throw new Error(`${uri.path.split('/').pop()}: ${read.error}`);
    }
    palettes.push(...read.palettes);
  }
  return storePalettes(state, palettes);
};

export const exportPalettes = async (state: vscode.Memento, names: readonly string[]): Promise<void> => {
  const stored = readStoredPalettes(state).palettes;
  const wanted = new Set(names.map((name) => String(name).toLowerCase()));
  const palettes = wanted.size ? stored.filter((palette) => wanted.has(palette.name.toLowerCase())) : stored;

  if (!palettes.length) {
    throw new Error(vscode.l10n.t('There is no palette to export'));
  }

  const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
  const uri = await vscode.window.showSaveDialog({
    filters: { 'Palette JSON': ['json'] },
    saveLabel: vscode.l10n.t('Export palettes'),
    title: vscode.l10n.t('Export map palettes'),
    defaultUri: folder && vscode.Uri.joinPath(folder, `${palettes.length === 1 ? palettes[0].name.replace(/[^\w -]+/g, '_') : 'palettes'}.json`),
  });

  if (uri) {
    await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(formatMapPalettes(palettes)));
  }
};
