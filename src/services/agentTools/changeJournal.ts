import { createHash } from 'crypto';
import type { Uri } from 'vscode';
import type { FileState } from '../../platform/writeFileStates';
import type { AgentChange, AgentToolContext, ChangeJournal, FileChange, JournalFile, TouchedFile } from './agentTool';

const MAX_CHANGES = 100;

const MAX_KEPT_SIZE = 64 * 1024 * 1024;

export const hashFileState = (state: FileState | undefined): string | undefined =>
  state && createHash('sha256').update('text' in state ? `t${state.text}` : Buffer.concat([Buffer.from('b'), state.bytes])).digest('hex');

const measureChange = (change: Omit<AgentChange, 'id'>): number =>
  change.files.reduce((sum, { before }) => sum + (!before ? 0 : 'text' in before ? before.text.length : before.bytes.length), 0);

export const createChangeJournal = (): ChangeJournal => {
  const changes: AgentChange[] = [];
  let nextId = 1;

  return {
    record: (change) => {
      const id = nextId++;

      changes.push({ ...change, id });
      while (changes.length > MAX_CHANGES || (changes.length > 1 && changes.reduce((sum, each) => sum + measureChange(each), 0) > MAX_KEPT_SIZE)) {
        changes.shift();
      }
      return id;
    },
    get: (id) => changes.find((change) => change.id === id),
    list: () => [...changes].reverse(),
    markReverted: (id, by) => {
      const change = changes.find((each) => each.id === id);

      if (change) {
        change.revertedBy = by;
      }
    },
  };
};

interface PlannedWrite {
  uri?: Uri;
  change: FileChange;
}

export const recordChange = async (
  context: Pick<AgentToolContext, 'journal' | 'snapshotFile'>,
  { title, tool }: { title: string; tool: string },
  planned: readonly PlannedWrite[],
  write: () => Promise<readonly TouchedFile[] | undefined>,
): Promise<{ files: readonly TouchedFile[]; changeId: number } | undefined> => {
  const before = new Map<string, FileState | undefined>();

  for (const { uri, change } of planned) {
    if (uri && change !== 'create') {
      before.set(uri.toString(), await context.snapshotFile(uri));
    }
  }

  const touched = await write();

  if (!touched) {
    return undefined;
  }

  const files: JournalFile[] = [];

  for (const { uri, change } of touched) {
    const key = uri.toString();
    const isBeforeUnknown = change !== 'create' && !before.has(key);
    const after = change === 'delete' ? undefined : await context.snapshotFile(uri);

    files.push({ uri, change, before: before.get(key), isBeforeUnknown: isBeforeUnknown || undefined, afterHash: hashFileState(after) });
  }
  return { files: touched, changeId: context.journal.record({ title, tool, files }) };
};
