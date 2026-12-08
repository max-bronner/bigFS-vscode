import { execFile } from 'child_process';
import { access, readdir } from 'fs/promises';
import os from 'os';
import path from 'path';

export interface ProgramHost {
  platform: NodeJS.Platform;
  env: Readonly<Record<string, string | undefined>>;
  home: string;
  exists(file: string): Promise<boolean>;
  list(folder: string): Promise<string[]>;
  queryRegistry(key: string): Promise<string | undefined>;
}

export const createProgramHost = (): ProgramHost => ({
  platform: process.platform,
  env: process.env,
  home: os.homedir(),
  exists: (file) => access(file).then(
    () => true,
    () => false,
  ),
  list: (folder) => readdir(folder).catch(() => []),
  queryRegistry: (key) =>
    new Promise((resolve) => {
      if (process.platform !== 'win32') {
        resolve(undefined);
        return;
      }
      execFile('reg', ['query', key], { timeout: 5000, windowsHide: true }, (error, stdout) =>
        resolve(error ? undefined : stdout),
      );
    }),
});

export interface RegistryValue {
  name: string;
  value: string;
}

export const readRegistryValues = (stdout: string): RegistryValue[] =>
  stdout.split(/\r?\n/).flatMap((line) => {
    const match = /^\s+(.+?)\s+REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/.exec(line);

    return match ? [{ name: match[1], value: match[2].replace(/^"(.*)"$/, '$1') }] : [];
  });

export const isDefaultValue = ({ name }: RegistryValue): boolean => /^\(.*\)$/.test(name);

export const readAppPath = (stdout: string): string | undefined =>
  readRegistryValues(stdout).find((each) => isDefaultValue(each) && /\.exe$/i.test(path.win32.basename(each.value)))?.value;

export const compareVersionsNewestFirst = (a: string, b: string): number => {
  const numbers = (name: string) => (name.match(/\d+/g) ?? []).map(Number);
  const [left, right] = [numbers(a), numbers(b)];

  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (right[index] ?? -1) - (left[index] ?? -1);

    if (difference) {
      return difference;
    }
  }
  return 0;
};

export const getProgramName = (file: string): string => {
  const isWindowsPath = /^[a-z]:[\\/]/i.test(file) || file.includes('\\');

  return (isWindowsPath ? path.win32 : path.posix).basename(file).replace(/\.exe$/i, '');
};
