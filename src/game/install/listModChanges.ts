import { getGameFiles } from './gameView';
import type { GameFile, GameNode } from './gameView';

export type ModChangeKind = 'added' | 'replaced' | 'unloaded';

export interface ModChange<T> {
  kind: ModChangeKind;
  copy: GameFile<T>;
  retail?: GameFile<T>;
  loaded?: GameFile<T>;
}

export const listModChanges = <T>(
  root: GameNode<T>,
  isRetail: (file: GameFile<T>) => boolean,
): ModChange<T>[] => {
  const changes: ModChange<T>[] = [];

  for (const node of getGameFiles(root)) {
    const winner = node.winner!;
    const copies = [winner, ...(node.shadowed ?? [])];
    const retail = copies.find(isRetail);

    for (const copy of copies) {
      if (copy === retail || isRetail(copy)) {
        continue;
      }

      if (copy !== winner) {
        changes.push({ kind: 'unloaded', copy, retail, loaded: winner });
      } else {
        changes.push(retail ? { kind: 'replaced', copy, retail } : { kind: 'added', copy });
      }
    }
  }
  return changes;
};
