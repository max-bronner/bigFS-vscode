import type { Uri } from 'vscode';
import { MAX_COUNTED_BYTES, TEXT_FILE_PATTERN, compareFileBytes } from '../../core/compareFileBytes';
import type { LineChanges } from '../../core/countLineChanges';
import type { ModChange } from '../../game/install/listModChanges';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import { getCopyUri, readCopy, stampCopy } from '../../services/archives/findModChanges';
import type { GameFileRef } from '../../services/archives/gameViewModel';

export type ModChangeStatus = 'added' | 'changed' | 'same' | 'unloaded';

export interface ModChangeRow {
  readonly type: 'file';
  change: ModChange<GameFileRef>;
  gamePath: string;
  uri: Uri;
  originalUri?: Uri;
  status: ModChangeStatus;
  isComparing: boolean;
  isText: boolean;
  lines?: LineChanges;
  size?: number;
  originalSize?: number;
}

type ComparedFacts = Pick<ModChangeRow, 'status' | 'isText' | 'lines' | 'size' | 'originalSize'>;

export type ComparisonCache = Map<string, ComparedFacts>;

export const createModChangeRows = (changes: readonly ModChange<GameFileRef>[]): ModChangeRow[] =>
  changes.map((change) => {
    const original = change.kind === 'unloaded' ? change.loaded : change.retail;

    return {
      type: 'file',
      change,
      gamePath: change.copy.entryPath,
      uri: getCopyUri(change.copy),
      originalUri: original && getCopyUri(original),
      status: change.kind === 'replaced' ? 'changed' : change.kind,
      isComparing: change.kind !== 'unloaded',
      isText: TEXT_FILE_PATTERN.test(change.copy.entryPath),
    };
  });

export const compareModChangeRow = async (
  row: ModChangeRow,
  archives: ArchiveModel,
  cache: ComparisonCache,
): Promise<void> => {
  const { change } = row;

  if (change.kind === 'unloaded') {
    row.isComparing = false;
    return;
  }

  const stamp = await stampCopy(archives, change.copy);
  const originalStamp = change.retail && (await stampCopy(archives, change.retail));
  const size = stamp?.size;
  const originalSize = originalStamp?.size;
  const key = [
    row.uri.toString(),
    size,
    stamp?.modified,
    row.originalUri?.toString(),
    originalSize,
    originalStamp?.modified,
  ].join('|');
  const cached = cache.get(key);

  if (cached) {
    Object.assign(row, cached, { isComparing: false });
    return;
  }

  const facts: ComparedFacts = { status: row.status, isText: row.isText, size, originalSize };

  if (change.retail && !row.isText && size !== undefined && size !== originalSize) {
    facts.status = 'changed';
  } else if (change.retail || (row.isText && (size ?? 0) <= MAX_COUNTED_BYTES)) {
    const [mine, theirs] = await Promise.all([readCopy(archives, change.copy), change.retail && readCopy(archives, change.retail)]);

    if (mine && (theirs || !change.retail)) {
      const compared = compareFileBytes(row.gamePath, theirs, mine);

      facts.isText = compared.isText;
      facts.lines = compared.lines;
      facts.status = !change.retail ? 'added' : compared.isSame ? 'same' : 'changed';
    }
  }

  cache.set(key, facts);
  Object.assign(row, facts, { isComparing: false });
};
