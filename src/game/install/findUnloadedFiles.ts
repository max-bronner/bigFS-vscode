import { isLoadedByLegend } from './subsystemLegend';
import type { LegendEntry } from './subsystemLegend';

export const NEVER_LOADED_FILES: ReadonlySet<string> = new Set(
  ['optionregistry', 'webpages', 'fxparticlesystemcustom', 'default/weapon', 'default/locomotor', 'gamedatadebug'].map(
    (name) => `data/ini/${name}.ini`,
  ),
);

const canBeUnloaded = (gamePath: string): boolean =>
  gamePath.startsWith('data/ini/') && /\.(ini|inc)$/.test(gamePath);

const isLoadedDirectly = (gamePath: string, legend: readonly LegendEntry[]): boolean =>
  !canBeUnloaded(gamePath) ||
  (gamePath.endsWith('.ini') && !NEVER_LOADED_FILES.has(gamePath)) ||
  isLoadedByLegend(gamePath, legend);

export const findUnloadedFiles = (
  includes: ReadonlyMap<string, readonly string[]>,
  legend: readonly LegendEntry[],
): Set<string> => {
  const loaded = new Set([...includes.keys()].filter((gamePath) => isLoadedDirectly(gamePath, legend)));
  const pending = [...loaded];

  for (let gamePath = pending.pop(); gamePath !== undefined; gamePath = pending.pop()) {
    for (const included of includes.get(gamePath) ?? []) {
      if (!loaded.has(included)) {
        loaded.add(included);
        pending.push(included);
      }
    }
  }
  return new Set([...includes.keys()].filter((gamePath) => !loaded.has(gamePath)));
};
