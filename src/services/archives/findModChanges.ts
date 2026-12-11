import { readFile, stat } from 'fs/promises';
import type { Uri } from 'vscode';
import type { GameFile } from '../../game/install/gameView';
import { listModChanges } from '../../game/install/listModChanges';
import type { ModChange } from '../../game/install/listModChanges';
import type { ArchiveModel } from './archiveModel';
import type { ArchiveSource } from './archiveSource';
import { createRetailTest } from './createRetailTest';
import type { GameFileRef, GameViewModel } from './gameViewModel';
import { getNodeUri } from './nodeAddress';

export interface FoundModChanges {
  stack: readonly ArchiveSource[];
  installs: readonly ArchiveSource[];
  changes: ModChange<GameFileRef>[];
}

export const getCopyUri = ({ ref }: GameFile<GameFileRef>): Uri =>
  ref.kind === 'entry' ? getNodeUri(ref.node) : ref.uri;

export const findModChanges = async (
  archives: ArchiveModel,
  gameView: GameViewModel,
  from?: Uri,
): Promise<FoundModChanges> => {
  const root = await gameView.getRoot(from);
  const { loadOrder } = archives;
  const stack = loadOrder.getStack(from);
  const installs = stack.filter(({ kind }) => kind !== 'mod');
  const { isRetailCopy } = await createRetailTest(archives, stack);

  return { stack, installs, changes: listModChanges(root, isRetailCopy) };
};

export interface CopyStamp {
  size: number;
  modified: number;
}

export const stampCopy = async (
  archives: ArchiveModel,
  { ref }: GameFile<GameFileRef>,
): Promise<CopyStamp | undefined> =>
  ref.kind === 'entry'
    ? { size: archives.getFileSize(ref.node), modified: ref.node.archive.getModifiedAt(ref.node.entryPath) }
    : stat(ref.uri.fsPath).then(
        (facts) => ({ size: facts.size, modified: facts.mtimeMs }),
        () => undefined,
      );

export const readCopy = async (
  archives: ArchiveModel,
  { ref }: GameFile<GameFileRef>,
): Promise<Uint8Array | undefined> =>
  ref.kind === 'entry'
    ? archives.getFileContent(ref.node)
    : readFile(ref.uri.fsPath).catch(() => undefined);
