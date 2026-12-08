import * as vscode from 'vscode';
import {
  MAX_MAP_BRUSHES,
  MAX_BRUSH_TEXT,
  formatMapBrushes,
  makeUniqueBrushName,
  parseMapBrushes,
  readMapBrush,
  readMapBrushes,
  toStoredBrush,
} from '../../game/mapbrush/mapBrush';
import type { MapBrush } from '../../game/mapbrush/mapBrush';

export const BRUSHES_KEY = 'bigfs.map.brushes';

export const LEGACY_BRUSHES_KEY = 'bigfs.map.scatterPalettes';

const MAX_IMPORT_FILES = 20;

const readStoredEntries = (state: vscode.Memento): unknown[] => {
  const stored = state.get<unknown>(BRUSHES_KEY) ?? state.get<unknown>(LEGACY_BRUSHES_KEY);

  return Array.isArray(stored) ? stored.slice(0, MAX_MAP_BRUSHES * 2) : [];
};

export interface StoredBrushes {
  brushes: MapBrush[];
  skipped: number;
}

export const readStoredBrushList = (state: vscode.Memento): StoredBrushes => {
  const brushes: MapBrush[] = [];
  let skipped = 0;

  for (const entry of readStoredEntries(state)) {
    const read = readMapBrush(entry);

    if ('error' in read || brushes.length >= MAX_MAP_BRUSHES) {
      skipped++;
    } else {
      brushes.push(read.mapBrush);
    }
  }
  return { brushes, skipped };
};

export const readStoredBrushes = (state: vscode.Memento): MapBrush[] => readStoredBrushList(state).brushes;

const getEntryName = (entry: unknown): string | undefined =>
  typeof entry === 'object' && entry !== null && typeof (entry as { name?: unknown }).name === 'string' ? (entry as { name: string }).name.trim().toLowerCase() : undefined;

const mergeBrushes = async (state: vscode.Memento, brushes: readonly MapBrush[], removed: ReadonlySet<string>): Promise<MapBrush[]> => {
  const byName = new Map(brushes.map((mapBrush) => [mapBrush.name.toLowerCase(), mapBrush]));
  const placed = new Set<string>();
  const merged = readStoredEntries(state).flatMap((entry): unknown[] => {
    const name = getEntryName(entry);
    const mapBrush = name === undefined ? undefined : byName.get(name);

    if (name !== undefined && mapBrush) {
      if (placed.has(name)) {
        return [];
      }
      placed.add(name);

      const stored = readMapBrush(entry);

      return [!('error' in stored) && JSON.stringify(stored.mapBrush) === JSON.stringify(mapBrush) ? entry : toStoredBrush(mapBrush)];
    }
    return name !== undefined && removed.has(name) ? [] : [entry];
  });

  for (const mapBrush of brushes) {
    if (!placed.has(mapBrush.name.toLowerCase())) {
      merged.push(toStoredBrush(mapBrush));
    }
  }
  if (merged.length > MAX_MAP_BRUSHES) {
    throw new Error(vscode.l10n.t('Up to {0} map brushes are kept', MAX_MAP_BRUSHES));
  }
  await state.update(BRUSHES_KEY, merged);
  return readStoredBrushes(state);
};

export const storeBrushes = async (state: vscode.Memento, value: unknown, shown: readonly string[] = []): Promise<MapBrush[]> => {
  const read = readMapBrushes(Array.isArray(value) ? value : []);

  if ('error' in read) {
    throw new Error(read.error);
  }

  const unique: MapBrush[] = [];

  for (const mapBrush of read.brushes) {
    unique.push({ ...mapBrush, name: makeUniqueBrushName(mapBrush.name, unique) });
  }

  const kept = new Set(unique.map((mapBrush) => mapBrush.name.toLowerCase()));

  return mergeBrushes(state, unique, new Set(shown.map((name) => name.toLowerCase()).filter((name) => !kept.has(name))));
};

export const importBrushes = async (state: vscode.Memento): Promise<MapBrush[] | undefined> => {
  const uris = await vscode.window.showOpenDialog({
    canSelectMany: true,
    filters: { 'Map brush JSON': ['json'] },
    openLabel: vscode.l10n.t('Import map brushes'),
    title: vscode.l10n.t('Import map brushes'),
  });

  if (!uris?.length) {
    return undefined;
  }

  const brushes = readStoredBrushes(state);

  for (const uri of uris.slice(0, MAX_IMPORT_FILES)) {
    const stat = await vscode.workspace.fs.stat(uri);

    if (stat.size > MAX_BRUSH_TEXT) {
      throw new Error(vscode.l10n.t('{0}: map brush JSON is read up to {1} KB', String(uri.path.split('/').pop()), MAX_BRUSH_TEXT / 1024));
    }

    const read = parseMapBrushes(new TextDecoder().decode(await vscode.workspace.fs.readFile(uri)));

    if ('error' in read) {
      throw new Error(`${uri.path.split('/').pop()}: ${read.error}`);
    }
    for (const mapBrush of read.brushes) {
      if (brushes.length >= MAX_MAP_BRUSHES) {
        throw new Error(vscode.l10n.t('Up to {0} map brushes are kept', MAX_MAP_BRUSHES));
      }
      brushes.push({ ...mapBrush, name: makeUniqueBrushName(mapBrush.name, brushes) });
    }
  }
  return mergeBrushes(state, brushes, new Set());
};

export const exportBrushes = async (state: vscode.Memento, names: readonly string[]): Promise<void> => {
  const stored = readStoredBrushes(state);
  const wanted = new Set(names.map((name) => String(name).toLowerCase()));
  const brushes = wanted.size ? stored.filter((mapBrush) => wanted.has(mapBrush.name.toLowerCase())) : stored;

  if (!brushes.length) {
    throw new Error(vscode.l10n.t('There is no map brush to export'));
  }

  const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
  const uri = await vscode.window.showSaveDialog({
    filters: { 'Map brush JSON': ['json'] },
    saveLabel: vscode.l10n.t('Export map brushes'),
    title: vscode.l10n.t('Export map brushes'),
    defaultUri: folder && vscode.Uri.joinPath(folder, `${brushes.length === 1 ? brushes[0].name.replace(/[^\w -]+/g, '_') : 'map brushes'}.json`),
  });

  if (uri) {
    await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(formatMapBrushes(brushes)));
  }
};
