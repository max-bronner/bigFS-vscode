import type { RgbaImage } from '../formats/texture/textureTools';
import { getTextureStem } from '../formats/w3d/w3dTextureSwaps';

export interface TextureOverrideWatcher {
  draws(stem: string): boolean;
  show(stem: string, image: RgbaImage | undefined): void;
  reload?(stem: string): void;
}

export interface TextureOverrideWatch {
  showHeld(): void;
  dispose(): void;
}

export interface TextureOverrides {
  set(path: string, image: RgbaImage): void;
  clear(path: string): void;
  noteWritten(path: string): void;
  get(path: string): RgbaImage | undefined;
  watch(watcher: TextureOverrideWatcher): TextureOverrideWatch;
}

export const createTextureOverrides = (): TextureOverrides => {
  const held = new Map<string, RgbaImage>();
  const watchers = new Map<TextureOverrideWatcher, Set<string>>();

  const send = (watcher: TextureOverrideWatcher, shown: Set<string>, stem: string, image: RgbaImage | undefined) => {
    if (image ? watcher.draws(stem) : shown.has(stem)) {
      watcher.show(stem, image);
    }
    if (image && watcher.draws(stem)) {
      shown.add(stem);
    } else if (!image) {
      shown.delete(stem);
    }
  };

  return {
    set: (path, image) => {
      const stem = getTextureStem(path);

      held.set(stem, image);
      watchers.forEach((shown, watcher) => send(watcher, shown, stem, image));
    },
    clear: (path) => {
      const stem = getTextureStem(path);

      if (held.delete(stem)) {
        watchers.forEach((shown, watcher) => send(watcher, shown, stem, undefined));
      }
    },
    noteWritten: (path) => {
      const stem = getTextureStem(path);

      watchers.forEach((_shown, watcher) => watcher.draws(stem) && watcher.reload?.(stem));
    },
    get: (path) => held.get(getTextureStem(path)),
    watch: (watcher) => {
      const shown = new Set<string>();

      watchers.set(watcher, shown);
      return {
        showHeld: () => held.forEach((image, stem) => send(watcher, shown, stem, image)),
        dispose: () => {
          watchers.delete(watcher);
        },
      };
    },
  };
};
