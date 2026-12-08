import { execFile } from 'child_process';
import { readdir, readFile } from 'fs/promises';
import { homedir } from 'os';
import * as path from 'path';

export type GameId = 'bfme' | 'bfme2' | 'rotwk';

export interface GameInfo {
  id: GameId;
  title: string;
  executable: string;
  registryKeys: readonly string[];
  folders: readonly string[];
}

export const GAMES: readonly GameInfo[] = [
  {
    id: 'rotwk',
    title: 'The Lord of the Rings: The Rise of the Witch-king',
    executable: 'lotrbfme2ep1.exe',
    registryKeys: [
      'Electronic Arts\\Electronic Arts\\The Lord of the Rings, The Rise of the Witch-king',
    ],
    folders: [
      'The Lord of the Rings, The Rise of the Witch-king',
      'The Lord of the Rings - The Rise of the Witch-king',
      'The Lord of the Rings, The Rise of the Witch-king(tm)',
    ],
  },
  {
    id: 'bfme2',
    title: 'The Lord of the Rings: The Battle for Middle-earth II',
    executable: 'lotrbfme2.exe',
    registryKeys: [
      'Electronic Arts\\Electronic Arts\\The Battle for Middle-earth II',
    ],
    folders: [
      'The Battle for Middle-earth II',
      'The Lord of the Rings, The Battle for Middle-earth II',
      'The Lord of the Rings - The Battle for Middle-earth II',
      'The Battle for Middle-earth(tm) II',
    ],
  },
  {
    id: 'bfme',
    title: 'The Lord of the Rings: The Battle for Middle-earth',
    executable: 'lotrbfme.exe',
    registryKeys: ['Electronic Arts\\EA Games\\The Battle for Middle-earth'],
    folders: [
      'The Battle for Middle-earth',
      'The Lord of the Rings, The Battle for Middle-earth',
      'The Lord of the Rings - The Battle for Middle-earth',
      'The Battle for Middle-earth(tm)',
    ],
  },
];

export interface FoundInstall {
  game: GameInfo;
  folder: string;
}

const INSTALL_VALUES = ['InstallPath', 'Install Dir'];

const normaliseFolder = (text: string): string =>
  text.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

const trimSeparator = (folder: string): string =>
  folder.length > 3 ? folder.replace(/[\\/]+$/, '') : folder;

export const parseRegistryInstallPaths = (stdout: string): string[] => {
  const found: string[] = [];

  for (const line of stdout.split(/\r?\n/)) {
    const match = /^\s+(.+?)\s+REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/.exec(line);

    if (match && INSTALL_VALUES.includes(match[1])) {
      found.push(trimSeparator(match[2]));
    }
  }

  return found;
};

export const parseWineRegistry = (text: string, game: GameInfo): string[] => {
  const doubled = (value: string) => value.replace(/\\/g, '\\\\');
  const wanted = game.registryKeys.flatMap((key) => [
    doubled(`software\\${key}`).toLowerCase(),
    doubled(`software\\wow6432node\\${key}`).toLowerCase(),
  ]);
  const found: string[] = [];
  let inKey = false;

  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('[')) {
      inKey = wanted.includes(line.slice(1, line.indexOf(']')).toLowerCase());
      continue;
    }

    const match = /^"([^"]+)"="((?:[^"\\]|\\.)*)"/.exec(line);

    if (inKey && match && INSTALL_VALUES.includes(match[1])) {
      found.push(trimSeparator(match[2].replace(/\\\\/g, '\\')));
    }
  }

  return found;
};

const PROGRAM_ROOTS = [
  'Program Files',
  'Program Files (x86)',
  'Program Files/EA Games',
  'Program Files (x86)/EA Games',
  'Program Files/Electronic Arts',
  'Program Files (x86)/Electronic Arts',
  'Program Files/Origin Games',
  'Program Files (x86)/Origin Games',
  'Program Files/Steam/steamapps/common',
  'Program Files (x86)/Steam/steamapps/common',
  'Origin Games',
  'EA Games',
  'Games',
];

const joinUnderRoots = (
  roots: readonly string[],
  join: (...parts: string[]) => string,
): string[] =>
  roots.flatMap((root) =>
    GAMES.flatMap((game) => game.folders.map((name) => join(root, name))),
  );

export interface Machine {
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
  home: string;
}

export const listWinePrefixRoots = (machine: Machine): string[] => {
  const { home, platform } = machine;

  if (platform === 'win32') {
    return [];
  }

  const roots = [
    path.posix.join(home, '.wine'),
    path.posix.join(home, '.local/share/wineprefixes'),
    path.posix.join(home, 'Games'),
    path.posix.join(home, '.var/app/com.usebottles.bottles/data/bottles/bottles'),
    path.posix.join(home, '.local/share/bottles/bottles'),
  ];

  if (platform === 'darwin') {
    roots.push(
      path.posix.join(home, 'Library/Application Support/CrossOver/Bottles'),
    );
  } else {
    roots.push(
      path.posix.join(home, '.steam/steam/steamapps/compatdata'),
      path.posix.join(home, '.local/share/Steam/steamapps/compatdata'),
      path.posix.join(
        home,
        '.var/app/com.valvesoftware.Steam/data/Steam/steamapps/compatdata',
      ),
    );
  }

  return roots;
};

export const listDriveCFolders = (
  prefix: string,
  children: string[],
): string[] => [
  path.posix.join(prefix, 'drive_c'),
  path.posix.join(prefix, 'pfx', 'drive_c'),
  ...children.flatMap((child) => [
    path.posix.join(prefix, child, 'drive_c'),
    path.posix.join(prefix, child, 'pfx', 'drive_c'),
  ]),
];

export const listWindowsCandidates = (machine: Machine): string[] => {
  const { env } = machine;
  const programs = [
    env['ProgramFiles'],
    env['ProgramFiles(x86)'],
    env['ProgramW6432'],
    'C:\\Program Files',
    'C:\\Program Files (x86)',
  ].filter((root): root is string => Boolean(root));
  const drives = ['C:', 'D:', 'E:', 'F:'];
  const roots = [
    ...programs.flatMap((root) => [
      root,
      path.win32.join(root, 'EA Games'),
      path.win32.join(root, 'Electronic Arts'),
      path.win32.join(root, 'Origin Games'),
      path.win32.join(root, 'Steam', 'steamapps', 'common'),
    ]),
    ...drives.flatMap((drive) => [
      `${drive}\\Origin Games`,
      `${drive}\\EA Games`,
      `${drive}\\Games`,
      `${drive}\\Program Files\\EA Games`,
    ]),
  ];

  return removeDuplicateFolders(joinUnderRoots(roots, path.win32.join));
};

export const listWineCandidates = (driveC: string): string[] =>
  joinUnderRoots(
    PROGRAM_ROOTS.map((root) => path.posix.join(driveC, root)),
    path.posix.join,
  );

const removeDuplicateFolders = (folders: string[]): string[] => {
  const seen = new Set<string>();

  return folders.filter((folder) => {
    const key = normaliseFolder(folder);

    if (seen.has(key)) {
      return false;
    }

    seen.add(key);
    return true;
  });
};

export interface DiscoveryHost {
  machine: Machine;
  list(folder: string): Promise<string[]>;
  read(file: string): Promise<string | undefined>;
  query(key: string, view: '32' | '64'): Promise<string | undefined>;
}

export const createSystemHost = (machine: Machine): DiscoveryHost => ({
  machine,
  list: (folder) => readdir(folder).catch(() => []),
  read: (file) => readFile(file, 'latin1').catch(() => undefined),
  query: (key, view) =>
    new Promise((resolve) => {
      if (machine.platform !== 'win32') {
        resolve(undefined);
        return;
      }

      try {
        execFile(
          'reg',
          ['query', `HKLM\\SOFTWARE\\${key}`, `/reg:${view}`],
          { timeout: 5000, windowsHide: true },
          (error, stdout) => resolve(error ? undefined : stdout),
        );
      } catch {
        resolve(undefined);
      }
    }),
});

export const identifyInstall = async (
  host: DiscoveryHost,
  folder: string,
): Promise<GameInfo | undefined> => {
  const names = new Set(
    (await host.list(folder)).map((name) => name.toLowerCase()),
  );

  return GAMES.find((game) => names.has(game.executable));
};

export const findInstalls = async (
  host: DiscoveryHost,
): Promise<FoundInstall[]> => {
  const candidates: string[] = [];
  const { machine } = host;

  if (machine.platform === 'win32') {
    for (const game of GAMES) {
      for (const key of game.registryKeys) {
        for (const view of ['32', '64'] as const) {
          const output = await host.query(key, view);

          if (output) {
            candidates.push(...parseRegistryInstallPaths(output));
          }
        }
      }
    }

    candidates.push(...listWindowsCandidates(machine));
  } else {
    for (const prefix of listWinePrefixRoots(machine)) {
      const children = await host.list(prefix);

      for (const driveC of listDriveCFolders(prefix, children)) {
        if (!(await host.list(driveC)).length) {
          continue;
        }

        const registry = await host.read(
          path.posix.join(path.posix.dirname(driveC), 'system.reg'),
        );

        for (const game of GAMES) {
          for (const windowsPath of registry
            ? parseWineRegistry(registry, game)
            : []) {
            const match = /^([a-z]):\\(.*)$/i.exec(windowsPath);

            if (match && match[1].toLowerCase() === 'c') {
              candidates.push(path.posix.join(driveC, ...match[2].split('\\')));
            }
          }
        }

        candidates.push(...listWineCandidates(driveC));
      }
    }
  }

  const found: FoundInstall[] = [];

  for (const folder of removeDuplicateFolders(candidates)) {
    const game = await identifyInstall(host, folder);

    if (game) {
      found.push({ game, folder });
    }
  }

  const rank = (install: FoundInstall) => GAMES.indexOf(install.game);

  return found
    .map((install, position) => ({ install, position }))
    .sort(
      (a, b) => rank(a.install) - rank(b.install) || a.position - b.position,
    )
    .map(({ install }) => install);
};

export interface InstallLookupOptions {
  fresh?: boolean;
}

export const createInstallLookup = (
  find: () => Promise<FoundInstall[]>,
): ((options?: InstallLookupOptions) => Promise<FoundInstall[]>) => {
  let lookup: Promise<FoundInstall[]> | undefined;

  return ({ fresh = false } = {}) => {
    if (fresh || !lookup) {
      const started: Promise<FoundInstall[]> = find().catch((error: unknown) => {
        if (lookup === started) {
          lookup = undefined;
        }
        throw error;
      });

      lookup = started;
    }
    return lookup;
  };
};

export const findMachineInstalls = createInstallLookup(() =>
  findInstalls(
    createSystemHost({ platform: process.platform, env: process.env, home: homedir() }),
  ),
);
