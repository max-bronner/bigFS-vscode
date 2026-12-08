import { readdir, stat } from 'fs/promises';
import path from 'path';

export interface SavedFileWatch {
  check(): Promise<void>;
  dispose(): void;
}

export interface SavedFileFilter {
  isWatched(name: string): boolean;
  listCompanions?(file: string, size: number): Promise<string[]>;
}

const MAX_FILES = 64;

const stampFile = async (file: string, filter: SavedFileFilter): Promise<{ stamp: string; size: number } | undefined> => {
  const found = await stat(file).catch(() => undefined);

  if (!found) {
    return undefined;
  }
  const parts = [`${found.size}:${found.mtimeMs}`];

  for (const companion of (await filter.listCompanions?.(file, found.size)) ?? []) {
    const held = await stat(companion).catch(() => undefined);

    parts.push(held ? `${held.size}:${held.mtimeMs}` : 'missing');
  }
  return { stamp: parts.join('|'), size: found.size };
};

export const watchSavedFiles = (
  folder: string,
  filter: SavedFileFilter,
  onSaved: (file: string) => Promise<void>,
  intervalMs = 1000,
  isHandedAtStart = true,
): SavedFileWatch => {
  const seen = new Map<string, string>();
  const handed = new Map<string, string>();
  let running: Promise<void> | undefined;
  let isDisposed = false;
  let isFirstLook = true;

  const look = async () => {
    const names = (await readdir(folder).catch(() => [] as string[])).filter((name) => filter.isWatched(name)).slice(0, MAX_FILES);
    const isStart = isFirstLook;

    isFirstLook = false;
    for (const name of names) {
      const file = path.join(folder, name);
      const found = await stampFile(file, filter);

      if (!found || isDisposed) {
        continue;
      }
      const { stamp } = found;
      const isSteady = seen.get(name) === stamp;

      seen.set(name, stamp);
      if (isStart && !isHandedAtStart) {
        handed.set(name, stamp);
      }
      if (isSteady && handed.get(name) !== stamp && found.size > 0) {
        handed.set(name, stamp);
        await onSaved(file);
      }
    }
  };
  const check = () =>
    (running ??= look()
      .catch(() => undefined)
      .finally(() => {
        running = undefined;
      }));
  const timer = setInterval(() => void check(), intervalMs);

  if (!isHandedAtStart) {
    void check();
  }
  return {
    check,
    dispose: () => {
      isDisposed = true;
      clearInterval(timer);
    },
  };
};
