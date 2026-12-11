const RETAIL_LOOSE_FOLDERS = ['data/cursors/', 'data/movies/'];

export const RETAIL_FILE_LIST_NAME = 'filelist.txt';

const CATALOGUE_NAME = 'asset.dat';

const readFileList = (text: string): Set<string> => {
  const files = new Set<string>();

  for (const line of text.split(/\r?\n/)) {
    const listed = line.split(',').slice(2).join(',').trim();

    if (listed && !listed.includes('*')) {
      files.add(listed.replace(/\\/g, '/').toLowerCase());
    }
  }
  return files;
};

export const createRetailLooseFileTest = (
  fileList: string | undefined,
): ((pathInInstall: string) => boolean) => {
  if (fileList === undefined) {
    return (pathInInstall) => {
      const key = pathInInstall.replace(/\\/g, '/').toLowerCase();

      return key === CATALOGUE_NAME || RETAIL_LOOSE_FOLDERS.some((folder) => key.startsWith(folder));
    };
  }

  const files = readFileList(fileList);

  return (pathInInstall) => files.has(pathInInstall.replace(/\\/g, '/').toLowerCase());
};
