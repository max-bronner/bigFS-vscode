export type FolderEntry<Folder, File> = { name: string; folder: Folder } | { name: string; file: File };

export const searchFolder = async <Folder, File>(
  root: Folder,
  readEntries: (folder: Folder) => Promise<FolderEntry<Folder, File>[]>,
  maxDepth: number,
  maxFiles: number,
): Promise<{ files: File[]; isCut: boolean }> => {
  const files: File[] = [];

  const search = async (folder: Folder, depth: number): Promise<boolean> => {
    const entries = await readEntries(folder);
    let isCut = false;

    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))) {
      if (files.length >= maxFiles) {
        return true;
      }
      if (!('folder' in entry)) {
        files.push(entry.file);
      } else if (depth < maxDepth) {
        isCut = (await search(entry.folder, depth + 1)) || isCut;
      } else {
        isCut = true;
      }
    }
    return isCut;
  };

  return { files, isCut: await search(root, 0) };
};
