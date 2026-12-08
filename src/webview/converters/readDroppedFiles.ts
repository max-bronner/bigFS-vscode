import { searchFolder } from '../../core/searchFolder';
import type { FolderEntry } from '../../core/searchFolder';
import { FOLDER_DEPTH, FOLDER_FILES } from './protocol';

export interface DroppedFile {
  file: File;
  folder?: string;
}

export interface DroppedFiles {
  files: DroppedFile[];
  isCut: boolean;
}

const readEntries = async (
  folder: FileSystemDirectoryEntry,
): Promise<FolderEntry<FileSystemDirectoryEntry, FileSystemFileEntry>[]> => {
  const reader = folder.createReader();
  const entries: FileSystemEntry[] = [];

  while (entries.length <= FOLDER_FILES) {
    const batch = await new Promise<FileSystemEntry[]>((resolve) => reader.readEntries(resolve, () => resolve([])));

    if (!batch.length) {
      break;
    }
    entries.push(...batch);
  }
  return entries.map((entry) =>
    entry.isDirectory
      ? { name: entry.name, folder: entry as FileSystemDirectoryEntry }
      : { name: entry.name, file: entry as FileSystemFileEntry },
  );
};

const readFile = (entry: FileSystemFileEntry): Promise<File | undefined> =>
  new Promise((resolve) => entry.file(resolve, () => resolve(undefined)));

export const readDroppedFiles = async (dataTransfer: DataTransfer): Promise<DroppedFiles> => {
  const taken = [...dataTransfer.items]
    .filter((item) => item.kind === 'file')
    .map((item) => ({ entry: item.webkitGetAsEntry(), file: item.getAsFile() }));
  const files: DroppedFile[] = [];
  let isCut = false;

  for (const { entry, file } of taken) {
    if (files.length >= FOLDER_FILES) {
      isCut = true;
      break;
    }
    if (entry?.isDirectory) {
      const below = await searchFolder(
        entry as FileSystemDirectoryEntry,
        readEntries,
        FOLDER_DEPTH,
        FOLDER_FILES - files.length,
      );

      isCut = below.isCut || isCut;
      for (const found of await Promise.all(below.files.map(readFile))) {
        if (found) {
          files.push({ file: found, folder: entry.name });
        }
      }
    } else if (file) {
      files.push({ file });
    }
  }
  return { files, isCut };
};
