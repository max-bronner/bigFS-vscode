import { l10n } from '../../core/l10n';
import { isRecord } from '../../core/isRecord';

export interface PaletteEntry {
  kind: 'template' | 'texture' | 'brush';
  name: string;
}

export interface MapPalette {
  kind: 'palette';
  name: string;
  items: PaletteItem[];
}

export type PaletteItem = PaletteEntry | MapPalette;

export type PalettePath = readonly number[];

export const MAP_PALETTE_VERSION = 1;

export const MAX_PALETTE_DEPTH = 8;
export const MAX_PALETTE_ITEMS = 5000;
export const MAX_PALETTE_NAME = 80;
const MAX_ENTRY_NAME = 255;
export const MAX_PALETTE_TEXT = 2 * 1024 * 1024;

const EXPORT_KEY = 'bigfsMapPalettes';

const KINDS: readonly PaletteEntry['kind'][] = ['template', 'texture', 'brush'];

const isName = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max && !/[\x00-\x1f\x7f]/.test(value);

const readPalette = (value: unknown, depth: number, budget: { left: number }): MapPalette | string => {
  if (!isRecord(value) || !isName(value.name, MAX_PALETTE_NAME)) {
    return l10n.t('A palette is an object with a name of 1 to {0} printable characters', MAX_PALETTE_NAME);
  }

  const name = value.name.trim();

  if (depth > MAX_PALETTE_DEPTH) {
    return l10n.t('Palette {0}: palettes nest {1} deep at most', name, MAX_PALETTE_DEPTH);
  }
  if (!Array.isArray(value.items)) {
    return l10n.t('Palette {0}: items is a list', name);
  }

  const items: PaletteItem[] = [];

  for (const raw of value.items as unknown[]) {
    if (--budget.left < 0) {
      return l10n.t('Palettes hold {0} items at most', MAX_PALETTE_ITEMS);
    }
    if (isRecord(raw) && raw.kind === 'palette') {
      const nested = readPalette(raw, depth + 1, budget);

      if (typeof nested === 'string') {
        return nested;
      }
      items.push(nested);
      continue;
    }

    const kind = isRecord(raw) ? KINDS.find((each) => each === raw.kind) : undefined;

    if (!kind || !isName((raw as Record<string, unknown>).name, MAX_ENTRY_NAME)) {
      return l10n.t('Palette {0}: each item is a template, texture or brush with a name, or a palette', name);
    }
    items.push({ kind, name: ((raw as Record<string, unknown>).name as string).trim() });
  }
  return { kind: 'palette', name, items };
};

export const readMapPalettes = (value: unknown): { palettes: MapPalette[] } | { error: string } => {
  const list = Array.isArray(value) ? value : isRecord(value) && Array.isArray(value.palettes) ? value.palettes : isRecord(value) ? [value] : undefined;

  if (!list) {
    return { error: l10n.t('Palette JSON is a palette, a list of them, or an export of bigFS') };
  }

  const budget = { left: MAX_PALETTE_ITEMS };
  const palettes: MapPalette[] = [];

  for (const raw of list as unknown[]) {
    if (--budget.left < 0) {
      return { error: l10n.t('Palettes hold {0} items at most', MAX_PALETTE_ITEMS) };
    }

    const read = readPalette(raw, 1, budget);

    if (typeof read === 'string') {
      return { error: read };
    }
    palettes.push(read);
  }
  return { palettes };
};

export const parseMapPalettes = (text: string): { palettes: MapPalette[] } | { error: string } => {
  if (text.length > MAX_PALETTE_TEXT) {
    return { error: l10n.t('Palette JSON is read up to {0} KB', MAX_PALETTE_TEXT / 1024) };
  }
  try {
    return readMapPalettes(JSON.parse(text));
  } catch {
    return { error: l10n.t('This file is not JSON') };
  }
};

export const toStoredPalettes = (palettes: readonly MapPalette[]): { version: number; palettes: readonly MapPalette[] } => ({ version: MAP_PALETTE_VERSION, palettes });

export const formatMapPalettes = (palettes: readonly MapPalette[]): string => `${JSON.stringify({ [EXPORT_KEY]: MAP_PALETTE_VERSION, palettes }, undefined, 2)}\n`;

export const getPaletteItem = (palettes: readonly MapPalette[], path: PalettePath): PaletteItem | undefined => {
  let items: readonly PaletteItem[] = palettes;
  let item: PaletteItem | undefined;

  for (const index of path) {
    item = items[index];
    if (!item) {
      return undefined;
    }
    items = item.kind === 'palette' ? item.items : [];
  }
  return item;
};

const getDepth = (item: PaletteItem): number =>
  item.kind === 'palette' ? 1 + item.items.reduce((deepest, each) => Math.max(deepest, getDepth(each)), 0) : 0;

const isSameEntry = (a: PaletteItem, b: PaletteItem): boolean => a.kind !== 'palette' && a.kind === b.kind && a.name.toLowerCase() === b.name.toLowerCase();

const copyDown = (palettes: readonly MapPalette[], path: PalettePath): { palettes: MapPalette[]; items: PaletteItem[] } | undefined => {
  const copy = structuredClone(palettes) as MapPalette[];
  let items: PaletteItem[] = copy;

  for (const index of path) {
    const item = items[index];

    if (!item || item.kind !== 'palette') {
      return undefined;
    }
    items = item.items;
  }
  return { palettes: copy, items };
};

export const insertPaletteItem = (
  palettes: readonly MapPalette[],
  parent: PalettePath,
  index: number,
  item: PaletteItem,
): { palettes: MapPalette[] } | { error: string } => {
  if (!parent.length && item.kind !== 'palette') {
    return { error: l10n.t('Put it in a palette: pick one, or make one with New palette') };
  }
  if (parent.length + getDepth(item) > MAX_PALETTE_DEPTH) {
    return { error: l10n.t('Palettes nest {0} deep at most', MAX_PALETTE_DEPTH) };
  }

  const copied = copyDown(palettes, parent);

  if (!copied) {
    return { error: l10n.t('That palette is gone') };
  }

  const { items } = copied;
  const twin = items.findIndex((each) => isSameEntry(each, item));
  let at = Math.min(Math.max(index, 0), items.length);

  if (twin >= 0) {
    items.splice(twin, 1);
    at -= twin < at ? 1 : 0;
  }
  items.splice(at, 0, structuredClone(item));
  return countItems(copied.palettes) > MAX_PALETTE_ITEMS ? { error: l10n.t('Palettes hold {0} items at most', MAX_PALETTE_ITEMS) } : { palettes: copied.palettes };
};

export const appendPaletteEntries = (
  palettes: readonly MapPalette[],
  parent: PalettePath,
  entries: readonly PaletteEntry[],
): { palettes: MapPalette[]; added: string[]; present: string[] } | { error: string } => {
  const target = parent.length ? getPaletteItem(palettes, parent) : undefined;

  if (target?.kind !== 'palette') {
    return { error: l10n.t('Put it in a palette: pick one, or make one with New palette') };
  }

  const copied = copyDown(palettes, parent)!;
  const added: string[] = [];
  const present: string[] = [];

  for (const entry of entries) {
    if (copied.items.some((each) => isSameEntry(each, entry))) {
      present.push(entry.name);
    } else {
      copied.items.push({ kind: entry.kind, name: entry.name });
      added.push(entry.name);
    }
  }
  return countItems(copied.palettes) > MAX_PALETTE_ITEMS ? { error: l10n.t('Palettes hold {0} items at most', MAX_PALETTE_ITEMS) } : { palettes: copied.palettes, added, present };
};

export const countItems = (items: readonly PaletteItem[]): number =>
  items.reduce((sum, item) => sum + 1 + (item.kind === 'palette' ? countItems(item.items) : 0), 0);

export const removePaletteItem = (palettes: readonly MapPalette[], path: PalettePath): MapPalette[] => {
  const copied = path.length ? copyDown(palettes, path.slice(0, -1)) : undefined;

  if (!copied || path.at(-1)! >= copied.items.length) {
    return structuredClone(palettes) as MapPalette[];
  }
  copied.items.splice(path.at(-1)!, 1);
  return copied.palettes;
};

export const movePaletteItem = (
  palettes: readonly MapPalette[],
  from: PalettePath,
  parent: PalettePath,
  index: number,
): { palettes: MapPalette[] } | { error: string } => {
  const item = getPaletteItem(palettes, from);

  if (!item) {
    return { error: l10n.t('That item is gone') };
  }
  if (item.kind === 'palette' && parent.length >= from.length && from.every((step, at) => parent[at] === step)) {
    return { error: l10n.t('A palette cannot go inside itself') };
  }

  const isSameParent = parent.length === from.length - 1 && parent.every((step, at) => from[at] === step);
  const adjustedParent = parent.map((step, at) => (at === from.length - 1 && from.slice(0, at).every((each, up) => parent[up] === each) && step > from[at] ? step - 1 : step));
  const adjustedIndex = isSameParent && index > from.at(-1)! ? index - 1 : index;

  return insertPaletteItem(removePaletteItem(palettes, from), adjustedParent, adjustedIndex, item);
};

export const renamePalette = (palettes: readonly MapPalette[], path: PalettePath, name: string): { palettes: MapPalette[] } | { error: string } => {
  if (!isName(name, MAX_PALETTE_NAME)) {
    return { error: l10n.t('A palette\'s name is 1 to {0} printable characters', MAX_PALETTE_NAME) };
  }

  const copied = copyDown(palettes, path.slice(0, -1));
  const item = copied?.items[path.at(-1) ?? -1];

  if (!copied || item?.kind !== 'palette') {
    return { error: l10n.t('That palette is gone') };
  }
  item.name = name.trim();
  return { palettes: copied.palettes };
};
