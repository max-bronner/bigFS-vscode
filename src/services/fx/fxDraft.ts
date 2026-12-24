import { editLines } from '../../core/lineEdit';
import type { LineEdit } from '../../core/lineEdit';
import { findParticleDefinitions } from '../../formats/particles/particleDefinitions';
import { listDefinitionHeaders, shiftDefinitionHeaders } from './definitionHeaders';

export const NEW_DEFINITIONS_URI = 'bigfs-new-fx:/new.ini';

interface Tracked {
  uri: string;
  keyword: string;
  name: string;
  original: readonly string[];
  saved: readonly string[];
}

export interface DraftBlock {
  uri: string;
  keyword: string;
  name: string;
  base: readonly string[];
  lines: readonly string[];
}

export interface PlacedBlock {
  block: DraftBlock;
  startLine: number;
  length: number;
}

export interface SavedFile {
  from: string;
  to: string;
  lines: readonly string[];
  blocks?: readonly { keyword: string; name: string }[];
}

type State = ReadonlyMap<string, readonly string[]>;

const toKey = (uri: string, keyword: string, name: string) => `${uri}\n${keyword.toLowerCase()} ${name.toLowerCase()}`;

const isSameLines = (a: readonly string[], b: readonly string[]) => a === b || (a.length === b.length && a.every((line, at) => line === b[at]));

export const writeBlocks = (lines: readonly string[], placed: readonly PlacedBlock[]): string[] => {
  const result = [...lines];
  const isNew = ({ length }: PlacedBlock) => length === 0;

  for (const { block, startLine, length } of [...placed].filter((each) => !isNew(each)).sort((a, b) => b.startLine - a.startLine)) {
    result.splice(startLine, length, ...block.lines);
  }
  for (const { block } of placed.filter(isNew)) {
    while (result.length && !result[result.length - 1].trim()) {
      result.pop();
    }
    result.push(...(result.length ? [''] : []), ...block.lines);
  }
  return result;
};

export const createFxDraft = () => {
  let tracked = new Map<string, Tracked>();
  let state: State = new Map();
  let past: State[] = [];
  let future: State[] = [];
  const known = new Map<string, readonly string[]>();
  const outdated = new Set<string>();
  let version = 0;
  const applied = new Map<string, { base: readonly string[]; version: number; lines: string[] }>();
  let grouping: 'none' | 'open' | 'changed' = 'none';

  const getLines = (key: string) => state.get(key) ?? tracked.get(key)!.original;

  const listUnsaved = (): DraftBlock[] =>
    [...tracked]
      .filter(([key, block]) => !isSameLines(getLines(key), block.saved))
      .map(([key, block]) => ({ uri: block.uri, keyword: block.keyword, name: block.name, base: block.saved, lines: getLines(key) }));

  const placeBlocks = (uri: string, lines: readonly string[]): PlacedBlock[] => {
    const held = listUnsaved().filter((block) => block.uri === uri);

    if (!held.length) {
      return [];
    }

    const definitions = listDefinitionHeaders(lines);

    return held
      .flatMap((block) => {
        const found = definitions.find((each) => toKey(uri, each.keyword, each.name) === toKey(uri, block.keyword, block.name));

        if (found) {
          return [{ block, startLine: found.startLine, length: found.endLine - found.startLine + 1 }];
        }
        return !block.base.length && block.lines.length ? [{ block, startLine: lines.length, length: 0 }] : [];
      })
      .sort((a, b) => b.startLine - a.startLine);
  };

  const change = (next: State) => {
    if (grouping !== 'changed') {
      past.push(state);
      grouping = grouping === 'open' ? 'changed' : grouping;
    }
    future = [];
    state = next;
    version += 1;
  };

  const clear = () => {
    tracked = new Map();
    state = new Map();
    past = [];
    future = [];
    outdated.clear();
    version += 1;
  };

  const holdsSaved = (uri: string, lines: readonly string[]) => {
    const definitions = listDefinitionHeaders(lines);

    return [...tracked].every(([key, block]) => {
      if (block.uri !== uri) {
        return true;
      }

      const found = definitions.find((each) => toKey(uri, each.keyword, each.name) === key);

      return isSameLines(found ? lines.slice(found.startLine, found.endLine + 1) : [], block.saved);
    });
  };

  return {
    get count() {
      return listUnsaved().length;
    },
    get uris() {
      return [...new Set(listUnsaved().map((block) => block.uri))];
    },
    get trackedUris() {
      return [...new Set([...tracked.values()].map((block) => block.uri))];
    },
    has: (uri: string) => listUnsaved().some((block) => block.uri === uri),
    apply(uri: string, lines: readonly string[]): string[] {
      const last = applied.get(uri);

      if (last?.base === lines && last.version === version) {
        return last.lines;
      }

      const placed = placeBlocks(uri, lines);
      const result = writeBlocks(lines, placed);

      if (placed.every(({ block, length }) => length > 0 && block.lines.length > 0)) {
        shiftDefinitionHeaders(
          lines,
          result,
          placed.map(({ block, startLine, length }) => ({ startLine, length, newLength: block.lines.length })),
        );
      }
      applied.set(uri, { base: lines, version, lines: result });
      return result;
    },
    sync(uri: string, lines: readonly string[]) {
      const before = known.get(uri);
      const isChanged = !!before && !isSameLines(before, lines);

      known.set(uri, lines);
      if (listUnsaved().length) {
        if (isChanged) {
          outdated.add(uri);
        }
      } else if (isChanged || (outdated.has(uri) && !holdsSaved(uri, lines))) {
        clear();
      }
    },
    stage(uri: string, seen: { startLine: number; lines: readonly string[] }, edit: LineEdit): boolean {
      const [header] = findParticleDefinitions(seen.lines.join('\n'));

      if (!header) {
        return false;
      }

      const key = toKey(uri, header.keyword, header.name);
      const lines = editLines(seen.lines, { ...edit, line: edit.line - seen.startLine });

      if (isSameLines(lines, seen.lines)) {
        return true;
      }
      if (!tracked.has(key)) {
        tracked.set(key, { uri, keyword: header.keyword, name: header.name, original: seen.lines, saved: seen.lines });
      }
      change(new Map(state).set(key, lines));
      return true;
    },
    stageNew(header: { keyword: string; name: string }, lines: readonly string[]): void {
      const found = [...tracked].find(
        ([key, block]) => key === toKey(block.uri, header.keyword, header.name) && !block.original.length,
      );
      const key = found?.[0] ?? toKey(NEW_DEFINITIONS_URI, header.keyword, header.name);

      if (!found) {
        if (!lines.length) {
          return;
        }
        tracked.set(key, { uri: NEW_DEFINITIONS_URI, keyword: header.keyword, name: header.name, original: [], saved: [] });
      }
      change(new Map(state).set(key, lines));
    },
    isNew: (keyword: string, name: string): boolean =>
      listUnsaved().some(
        (block) => !block.base.length && block.keyword.toLowerCase() === keyword.toLowerCase() && block.name.toLowerCase() === name.toLowerCase(),
      ),
    async group<T>(run: () => Promise<T> | T): Promise<T> {
      if (grouping !== 'none') {
        return run();
      }
      grouping = 'open';
      try {
        return await run();
      } finally {
        grouping = 'none';
      }
    },
    reset() {
      const unsaved = [...tracked].filter(([key, block]) => !isSameLines(getLines(key), block.saved));

      if (unsaved.length) {
        change(new Map([...state, ...unsaved.map(([key, block]) => [key, block.saved] as const)]));
      }
    },
    place(uri: string, lines: readonly string[]): PlacedBlock[] | string {
      const placed = placeBlocks(uri, lines);
      const lost = listUnsaved().find((block) => {
        if (block.uri !== uri) {
          return false;
        }

        const found = placed.find((each) => toKey(uri, each.block.keyword, each.block.name) === toKey(uri, block.keyword, block.name));

        return !found || !isSameLines(lines.slice(found.startLine, found.startLine + found.length), block.base);
      });

      return lost ? lost.name : placed;
    },
    commit(files: readonly SavedFile[]) {
      for (const { from, to, lines, blocks } of files) {
        const renamed = new Map<string, string>();

        for (const [key, block] of [...tracked]) {
          if (block.uri !== from || (blocks && !blocks.some((each) => toKey(from, each.keyword, each.name) === key))) {
            continue;
          }

          const next = toKey(to, block.keyword, block.name);

          renamed.set(key, next);
          tracked.delete(key);
          tracked.set(next, { ...block, uri: to, saved: getLines(key) });
          if (next !== key && state.has(key)) {
            state = new Map(state).set(next, state.get(key)!);
          }
        }

        const rename = (held: State): State => new Map([...held].map(([key, value]) => [renamed.get(key) ?? key, value]));

        state = rename(state);
        past = past.map(rename);
        future = future.map(rename);
        known.set(to, [...lines]);
      }
      version += 1;
    },
    undo(): boolean {
      const previous = past.pop();

      if (previous) {
        future.push(state);
        state = previous;
        version += 1;
      }
      return !!previous;
    },
    redo(): boolean {
      const next = future.pop();

      if (next) {
        past.push(state);
        state = next;
        version += 1;
      }
      return !!next;
    },
    clear,
  };
};

export type FxDraft = ReturnType<typeof createFxDraft>;
