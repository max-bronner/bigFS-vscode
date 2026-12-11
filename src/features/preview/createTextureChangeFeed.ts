import type { Disposable, Event } from 'vscode';
import { createDebouncer } from '../../core/debounce';
import { getTextureStem } from '../../formats/w3d/w3dTextureSwaps';

export interface LooseFileChange {
  path: string;
  isAddedOrRemoved: boolean;
}

export interface TextureChangeSources {
  onDidChangeLooseFile: Event<LooseFileChange>;
  onDidChangeArchive: Event<{ entries?: readonly string[] }>;
  onDidChangeLoadOrder: Event<void>;
  invalidateGameView(): void;
}

export type TextureChangeListener = (stems: ReadonlySet<string> | undefined) => void;

export interface TextureChangeFeed extends Disposable {
  watch(listener: TextureChangeListener): Disposable;
}

const TEXTURE_FILE = /\.(dds|tga|png|jpe?g)$/i;

export const TEXTURE_CHANGE_DELAY = 300;

export const createTextureChangeFeed = (
  sources: TextureChangeSources,
  delay = TEXTURE_CHANGE_DELAY,
): TextureChangeFeed => {
  const listeners = new Set<TextureChangeListener>();
  let stems: Set<string> | undefined = new Set();
  let changesWinners = false;

  const flush = createDebouncer(() => {
    const changed = stems;

    stems = new Set();
    if (changesWinners) {
      changesWinners = false;
      sources.invalidateGameView();
    }
    if (changed?.size === 0) {
      return;
    }
    listeners.forEach((listener) => listener(changed));
  }, delay);
  const addFiles = (paths: readonly string[]) => {
    for (const path of paths.filter((each) => TEXTURE_FILE.test(each))) {
      stems?.add(getTextureStem(path));
    }
  };
  const subscriptions = [
    sources.onDidChangeLooseFile(({ path, isAddedOrRemoved }) => {
      if (TEXTURE_FILE.test(path)) {
        addFiles([path]);
        changesWinners ||= isAddedOrRemoved;
        flush.schedule();
      }
    }),
    sources.onDidChangeArchive(({ entries }) => {
      if (entries && !entries.some((entry) => !/\.[^./]*$/.test(entry))) {
        addFiles(entries);
      } else {
        stems = undefined;
      }
      flush.schedule();
    }),
    sources.onDidChangeLoadOrder(() => {
      stems = undefined;
      flush.schedule();
    }),
  ];

  return {
    watch: (listener) => {
      listeners.add(listener);
      return { dispose: () => listeners.delete(listener) };
    },
    dispose: () => {
      flush.cancel();
      listeners.clear();
      subscriptions.forEach((subscription) => subscription.dispose());
    },
  };
};
