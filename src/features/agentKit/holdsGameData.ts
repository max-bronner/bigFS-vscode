import { readdir } from 'fs/promises';
import type { ArchiveSource } from '../../services/archives/archiveSource';

const GAME_DATA_FOLDERS = new Set(['data', 'art', 'audio', 'lang', 'maps']);

const hasGameFiles = async (folder: string): Promise<boolean> => {
  try {
    return (await readdir(folder, { withFileTypes: true })).some((entry) =>
      entry.isDirectory() ? GAME_DATA_FOLDERS.has(entry.name.toLowerCase()) : entry.name.toLowerCase().endsWith('.big'),
    );
  } catch {
    return false;
  }
};

export const holdsGameData = async (sources: readonly ArchiveSource[]): Promise<boolean> => {
  const folders = sources.filter((source) => !source.external);

  if (folders.some((source) => source.kind !== 'mod')) {
    return true;
  }
  const answers = await Promise.all(
    folders.filter((source) => source.baseUri.scheme === 'file').map((source) => hasGameFiles(source.baseUri.fsPath)),
  );

  return answers.includes(true);
};
