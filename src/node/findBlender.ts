import path from 'path';
import { compareVersionsNewestFirst, createProgramHost, isDefaultValue, readRegistryValues } from './programHost';
import type { ProgramHost } from './programHost';

export type BlenderSource = 'setting' | 'path' | 'folder' | 'registry';

export interface FoundBlender {
  path: string;
  source: BlenderSource;
}

export type BlenderHost = ProgramHost;

const REGISTRY_KEYS = [
  'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\blender.exe',
  'HKLM\\SOFTWARE\\BlenderFoundation',
];

export const createBlenderHost = createProgramHost;

export const parseBlenderRegistry = (stdout: string): string[] =>
  readRegistryValues(stdout).flatMap((each) => {
    if (isDefaultValue(each)) {
      return /\.exe$/i.test(each.value) ? [each.value] : [];
    }
    return /^install_?dir$/i.test(each.name) ? [path.win32.join(each.value, 'blender.exe')] : [];
  });

const listFolderCandidates = async (host: BlenderHost): Promise<string[]> => {
  const { env, home } = host;

  if (host.platform === 'win32') {
    const join = path.win32.join;
    const bases = [env.ProgramFiles, env.ProgramW6432, env['ProgramFiles(x86)'], env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs')]
      .filter((base): base is string => !!base);
    const installed: string[] = [];

    for (const base of [...new Set(bases)]) {
      const foundation = join(base, 'Blender Foundation');
      const versions = (await host.list(foundation))
        .filter((name) => /^blender/i.test(name))
        .sort(compareVersionsNewestFirst);

      installed.push(...versions.map((name) => join(foundation, name, 'blender.exe')));
    }
    const steam = env['ProgramFiles(x86)'] ? [join(env['ProgramFiles(x86)'], 'Steam', 'steamapps', 'common', 'Blender', 'blender.exe')] : [];

    return [...installed, ...steam];
  }
  if (host.platform === 'darwin') {
    return ['/Applications/Blender.app/Contents/MacOS/Blender', path.posix.join(home, 'Applications/Blender.app/Contents/MacOS/Blender')];
  }
  const opt = (await host.list('/opt'))
    .filter((name) => /^blender/i.test(name))
    .sort(compareVersionsNewestFirst)
    .map((name) => `/opt/${name}/blender`);

  return [
    '/usr/bin/blender',
    '/usr/local/bin/blender',
    '/snap/bin/blender',
    '/var/lib/flatpak/exports/bin/org.blender.Blender',
    path.posix.join(home, '.local/share/flatpak/exports/bin/org.blender.Blender'),
    ...opt,
  ];
};

export const listBlenderCandidates = async (
  setting: string,
  host: BlenderHost,
): Promise<{ path: string; source: BlenderSource }[]> => {
  if (setting.trim()) {
    return [{ path: setting.trim(), source: 'setting' }];
  }
  const isWindows = host.platform === 'win32';
  const separator = isWindows ? ';' : ':';
  const program = isWindows ? 'blender.exe' : 'blender';
  const join = isWindows ? path.win32.join : path.posix.join;
  const pathFolders = (host.env.PATH ?? host.env.Path ?? '').split(separator).filter(Boolean);

  return [
    ...pathFolders.map((folder) => ({ path: join(folder.replace(/^"(.*)"$/, '$1'), program), source: 'path' as const })),
    ...(await listFolderCandidates(host)).map((file) => ({ path: file, source: 'folder' as const })),
    ...(await listRegistryCandidates(host)).map((file) => ({ path: file, source: 'registry' as const })),
  ];
};

const listRegistryCandidates = async (host: BlenderHost): Promise<string[]> => {
  const registry: string[] = [];

  if (host.platform === 'win32') {
    for (const key of REGISTRY_KEYS) {
      registry.push(...parseBlenderRegistry((await host.queryRegistry(key)) ?? ''));
    }
  }
  return registry;
};

export const findBlender = async (setting: string, host: BlenderHost = createBlenderHost()): Promise<FoundBlender | undefined> => {
  const local = await listBlenderCandidates(setting, { ...host, queryRegistry: async () => undefined });

  for (const candidate of local) {
    if (await host.exists(candidate.path)) {
      return candidate;
    }
  }
  if (setting.trim()) {
    return undefined;
  }
  for (const file of await listRegistryCandidates(host)) {
    if (await host.exists(file)) {
      return { path: file, source: 'registry' };
    }
  }
  return undefined;
};
