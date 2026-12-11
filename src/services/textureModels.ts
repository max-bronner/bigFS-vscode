import type { Uri } from 'vscode';
import { createTextureModelIndex } from '../formats/w3d/textureModelIndex';
import type { TextureModel, TextureModelIndex } from '../formats/w3d/textureModelIndex';
import type { EntryLocator } from './entryLocator';

export interface TextureModelProgress {
  done: number;
  total: number;
}

export interface ModelSource {
  getKey(near: Uri): string;
  listModels(near: Uri): Promise<string[]>;
  readModel(file: string, near: Uri): Promise<Uint8Array | undefined>;
}

export interface TextureModels {
  find(texture: string, near: Uri, onProgress?: (progress: TextureModelProgress) => void): Promise<TextureModel[]>;
}

export const MAX_INDEXED_MODELS = 40_000;
const MAX_MODEL_BYTES = 32 * 1024 * 1024;
export const MAX_TEXTURE_MODELS = 1000;
const READS_AT_ONCE = 8;
const MAX_KEPT_INDEXES = 2;

interface IndexBuild {
  index: Promise<TextureModelIndex>;
  listeners: Set<(progress: TextureModelProgress) => void>;
  progress?: TextureModelProgress;
  isDropped?: boolean;
}

export const createTextureModels = (source: ModelSource): TextureModels => {
  const builds = new Map<string, IndexBuild>();

  const buildIndex = async (near: Uri, build: IndexBuild): Promise<TextureModelIndex> => {
    const index = createTextureModelIndex();
    const files = (await source.listModels(near).catch(() => [])).slice(0, MAX_INDEXED_MODELS);
    const report = (done: number) => {
      const progress = { done, total: files.length };

      build.progress = progress;
      build.listeners.forEach((listener) => listener(progress));
    };

    report(0);
    for (let at = 0; at < files.length && !build.isDropped; at += READS_AT_ONCE) {
      const batch = files.slice(at, at + READS_AT_ONCE);
      const read = await Promise.all(batch.map((file) => source.readModel(file, near).catch(() => undefined)));

      read.forEach((bytes, offset) => {
        if (!bytes || bytes.length > MAX_MODEL_BYTES) {
          return;
        }
        try {
          index.add(batch[offset], bytes);
        } catch {
        }
      });
      report(Math.min(files.length, at + READS_AT_ONCE));
    }
    return index;
  };

  const getBuild = (near: Uri): IndexBuild => {
    const key = source.getKey(near);
    const kept = builds.get(key);

    if (kept) {
      return kept;
    }
    const build: IndexBuild = { listeners: new Set(), index: Promise.resolve(createTextureModelIndex()) };

    build.index = buildIndex(near, build).catch(() => createTextureModelIndex());
    builds.set(key, build);
    for (const [oldKey, old] of builds) {
      if (builds.size <= MAX_KEPT_INDEXES) {
        break;
      }
      old.isDropped = true;
      builds.delete(oldKey);
    }
    return build;
  };

  const findIn = async (build: IndexBuild, texture: string, onProgress?: (progress: TextureModelProgress) => void) => {
    if (onProgress) {
      build.listeners.add(onProgress);
      if (build.progress) {
        onProgress(build.progress);
      }
    }
    try {
      return (await build.index).find(texture).slice(0, MAX_TEXTURE_MODELS);
    } finally {
      if (onProgress) {
        build.listeners.delete(onProgress);
      }
    }
  };

  return {
    async find(texture, near, onProgress) {
      const build = getBuild(near);
      const found = await findIn(build, texture, onProgress);

      return build.isDropped ? findIn(getBuild(near), texture, onProgress) : found;
    },
  };
};

export const createLocatorModelSource = (locator: EntryLocator): ModelSource => ({
  getKey: (near) => `${locator.getStackKey(near)}|${locator.revision}`,
  listModels: (near) => locator.findNames((name) => name.endsWith('.w3d'), '**/*.{w3d,W3D}', near),
  readModel: (file, near) => locator.read(file, near),
});
