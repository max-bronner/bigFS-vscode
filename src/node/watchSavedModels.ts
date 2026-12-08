import { readFile } from 'fs/promises';
import path from 'path';
import { watchSavedFiles } from './watchSavedFiles';
import type { SavedFileWatch } from './watchSavedFiles';

export type SavedModelWatch = SavedFileWatch;

const SAVED_MODEL = /\.(glb|gltf)$/i;
const MAX_GLTF_JSON_BYTES = 16 * 1024 * 1024;

const listBufferFiles = async (file: string, size: number): Promise<string[]> => {
  if (!/\.gltf$/i.test(file) || size > MAX_GLTF_JSON_BYTES) {
    return [];
  }
  try {
    const { buffers } = JSON.parse(await readFile(file, 'utf8')) as { buffers?: { uri?: unknown }[] };

    return (Array.isArray(buffers) ? buffers : [])
      .map((buffer) => buffer?.uri)
      .filter((uri): uri is string => typeof uri === 'string' && !uri.startsWith('data:'))
      .flatMap((uri) => {
        try {
          const name = decodeURIComponent(uri);

          return /^[^/\\:]+$/.test(name) && !name.startsWith('.') ? [path.join(path.dirname(file), name)] : [];
        } catch {
          return [];
        }
      });
  } catch {
    return [];
  }
};

export const watchSavedModels = (folder: string, onSaved: (file: string) => Promise<void>, intervalMs = 1000): SavedModelWatch =>
  watchSavedFiles(folder, { isWatched: (name) => SAVED_MODEL.test(name), listCompanions: listBufferFiles }, onSaved, intervalMs);
