import type { GameId, InstallKind } from './installLayers';
import { RETAIL_ARCHIVES, RETAIL_LANGUAGES } from './retailArchives';

type RetailFolder = '' | 'apt' | 'lang';

type RetailNameTest = (folder: RetailFolder, name: string) => boolean;

const createRetailNameTest = (games: readonly GameId[]): RetailNameTest => {
  const toSet = (names: readonly string[]) =>
    new Set(names.map((name) => name.toLowerCase()));
  const root = toSet(games.flatMap((game) => RETAIL_ARCHIVES[game].root));
  const apt = toSet(games.flatMap((game) => RETAIL_ARCHIVES[game].apt));
  const patches = games.flatMap((game) => RETAIL_ARCHIVES[game].languagePatches);
  const lang = new RegExp(
    `^(?:${RETAIL_LANGUAGES.join('|')})(?:audio|patch(?:${patches.join('|')}))?\\.big$`,
  );

  return (folder, name) => {
    if (folder === '') {
      return root.has(name);
    }

    return folder === 'apt' ? apt.has(name) : lang.test(name);
  };
};

const RETAIL_NAME_TESTS: Readonly<Record<GameId, RetailNameTest>> = {
  bfme2: createRetailNameTest(['bfme2']),
  rotwk: createRetailNameTest(['rotwk']),
};

const isAnyRetailName = createRetailNameTest(['bfme2', 'rotwk']);

const isRetailFolder = (folder: string | undefined): folder is RetailFolder =>
  folder === '' || folder === 'apt' || folder === 'lang';

export const getInstallFolderCandidates = (pathInSource: string): string[] => {
  const segments = pathInSource.split('/');
  const name = (segments.pop() ?? '').toLowerCase();
  const folder = segments.at(-1)?.toLowerCase();
  const candidates: string[] = [];

  if (isAnyRetailName('', name)) {
    candidates.push(segments.join('/'));
  }
  if (folder && isRetailFolder(folder) && isAnyRetailName(folder, name)) {
    candidates.push(segments.slice(0, -1).join('/'));
  }

  return candidates;
};

export const isGameArchive = (kind: InstallKind, pathInSource: string): boolean => {
  if (kind === 'mod') {
    return false;
  }

  const segments = pathInSource.toLowerCase().split('/');
  const name = segments.pop() ?? '';
  const folder = segments.join('/');

  return isRetailFolder(folder) && RETAIL_NAME_TESTS[kind](folder, name);
};

export const isGameArchiveBelow = (
  archivePath: string,
  installPaths: readonly string[],
  ignoreCase = process.platform !== 'linux',
): boolean => {
  const normalize = (value: string): string => {
    const slashed = value.trim().replace(/\\/g, '/').replace(/\/+$/, '');

    return ignoreCase ? slashed.toLowerCase() : slashed;
  };
  const candidates = getInstallFolderCandidates(normalize(archivePath));

  return installPaths.some(
    (installPath) =>
      installPath.trim() !== '' && candidates.includes(normalize(installPath)),
  );
};
