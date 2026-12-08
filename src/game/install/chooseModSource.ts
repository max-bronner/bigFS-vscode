import { l10n } from '../../core/l10n';
import type { InstallKind } from './installLayers';

export interface ModCandidate {
  id: string;
  kind: InstallKind;
  isReadOnly: boolean;
}

export type ModChoice<T extends ModCandidate> =
  | { kind: 'chosen'; source: T }
  | { kind: 'ask'; sources: T[] }
  | { kind: 'none'; reason: string };

export const chooseModSource = <T extends ModCandidate>(
  sources: readonly T[],
  edited: T | undefined,
): ModChoice<T> => {
  const isWritableMod = (source: T) => source.kind === 'mod' && !source.isReadOnly;

  if (edited && isWritableMod(edited)) {
    return { kind: 'chosen', source: edited };
  }

  const mods = sources.filter(isWritableMod);

  if (mods.length === 1) {
    return { kind: 'chosen', source: mods[0] };
  }
  return mods.length
    ? { kind: 'ask', sources: mods }
    : {
        kind: 'none',
        reason: l10n.t('No mod folder to write into: open or add a folder that is not a game install'),
      };
};
