const MAX_STEPS = 100;

export interface WrittenFile {
  uri: string;
  isCreated: boolean;
  version?: number;
}

export type UndoCheck =
  | { kind: 'run'; uri: string; files: WrittenFile[] }
  | { kind: 'none' }
  | { kind: 'changed'; uri: string }
  | { kind: 'created'; files: WrittenFile[] };

export interface WriteHistory {
  record(files: readonly WrittenFile[]): void;
  check(command: 'undo' | 'redo', readVersion: (uri: string) => number | undefined): UndoCheck;
  settle(command: 'undo' | 'redo', readVersion: (uri: string) => number | undefined): WrittenFile[];
  clear(): void;
}

export const createWriteHistory = (): WriteHistory => {
  let done: WrittenFile[][] = [];
  let undone: WrittenFile[][] = [];
  const expected = new Map<string, number>();

  const listEdited = (change: readonly WrittenFile[]) => change.filter((file) => !file.isCreated && file.version !== undefined);

  const clear = () => {
    done = [];
    undone = [];
    expected.clear();
  };

  return {
    record(files) {
      const change = [...files];

      done = [...done.slice(1 - MAX_STEPS), change];
      undone = [];
      for (const file of listEdited(change)) {
        expected.set(file.uri, file.version!);
      }
    },
    check(command, readVersion) {
      const change = (command === 'undo' ? done : undone).at(-1);

      if (!change) {
        return { kind: 'none' };
      }

      const edited = listEdited(change);

      if (!edited.length) {
        return { kind: 'created', files: change };
      }

      const moved = edited.find((file) => expected.get(file.uri) === undefined || readVersion(file.uri) !== expected.get(file.uri));

      return moved ? { kind: 'changed', uri: moved.uri } : { kind: 'run', uri: edited[0].uri, files: change };
    },
    settle(command, readVersion) {
      const [from, to] = command === 'undo' ? [done, undone] : [undone, done];
      const change = from.pop();
      const edited = change ? listEdited(change) : [];

      if (change && !edited.length) {
        return [];
      }
      const unmoved = edited.filter((file) => {
        const version = readVersion(file.uri);

        return version === undefined || version === expected.get(file.uri);
      });

      if (!change || !edited.length || unmoved.length === edited.length) {
        clear();
        return edited;
      }
      to.push(change);
      for (const file of edited) {
        expected.set(file.uri, readVersion(file.uri)!);
      }
      return unmoved;
    },
    clear,
  };
};
