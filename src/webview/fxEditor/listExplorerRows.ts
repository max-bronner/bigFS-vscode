import type { CatalogueEffect } from '../../game/fx/listCatalogueEffects';

export const MAX_EXPLORER_ROWS = 20_000;

export interface ExplorerRow {
  path: string;
  depth: number;
  kind: CatalogueEffect['kind'];
  name: string;
  isParent: boolean;
  isOpen: boolean;
  isLoop: boolean;
  isMissing: boolean;
}

export const toEffectKey = (effect: { kind: string; name: string }) => `${effect.kind} ${effect.name.toLowerCase()}`;

export const createEffectMap = (effects: readonly CatalogueEffect[]) => new Map(effects.map((effect) => [toEffectKey(effect), effect]));

export const listExplorerRows = (roots: readonly CatalogueEffect[], byKey: ReadonlyMap<string, CatalogueEffect>, open: ReadonlySet<string>): ExplorerRow[] => {
  const rows: ExplorerRow[] = [];
  const add = (reference: { kind: CatalogueEffect['kind']; name: string }, parent: string, depth: number, ancestors: Set<string>) => {
    if (rows.length >= MAX_EXPLORER_ROWS) {
      return;
    }

    const key = toEffectKey(reference);
    const effect = byKey.get(key);
    const path = parent ? `${parent}>${key}` : key;
    const isLoop = ancestors.has(key);
    const isParent = !isLoop && !!effect?.uses.length;
    const isOpen = isParent && open.has(path);

    rows.push({ path, depth, kind: reference.kind, name: effect?.name ?? reference.name, isParent, isOpen, isLoop, isMissing: !effect });
    if (isOpen) {
      ancestors.add(key);
      effect!.uses.forEach((each) => add(each, path, depth + 1, ancestors));
      ancestors.delete(key);
    }
  };

  roots.forEach((root) => add(root, '', 0, new Set()));
  return rows;
};

export const listPathsBelow = (path: string, byKey: ReadonlyMap<string, CatalogueEffect>): string[] => {
  const paths: string[] = [];
  const walk = (at: string, ancestors: Set<string>) => {
    const key = at.slice(at.lastIndexOf('>') + 1);
    const effect = byKey.get(key);

    if (!effect?.uses.length || ancestors.has(key) || paths.length >= MAX_EXPLORER_ROWS) {
      return;
    }
    paths.push(at);
    ancestors.add(key);
    effect.uses.forEach((each) => walk(`${at}>${toEffectKey(each)}`, ancestors));
    ancestors.delete(key);
  };

  walk(path, new Set(path.split('>').slice(0, -1)));
  return paths;
};
