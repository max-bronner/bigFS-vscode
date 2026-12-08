import { spawn } from 'child_process';
import path from 'path';
import { l10n } from '../core/l10n';

export type PlaceholderValues = Readonly<Record<string, string>>;

export interface ProgramCommand {
  command: string;
  args: readonly string[];
  env?: Readonly<Record<string, string>>;
}

const fillPlaceholders = (part: string, values: PlaceholderValues) =>
  part.replace(/\{(\w+)\}/g, (match, key: string) => (Object.hasOwn(values, key) ? values[key] : match));

export const splitCommandLine = (commandLine: string, values: PlaceholderValues): string[] => {
  const parts: string[] = [];
  let current = '';
  let isQuoted = false;
  let hasPart = false;

  for (const char of commandLine) {
    if (char === '"') {
      isQuoted = !isQuoted;
      hasPart = true;
    } else if (/\s/.test(char) && !isQuoted) {
      if (hasPart) {
        parts.push(current);
      }
      current = '';
      hasPart = false;
    } else {
      current += char;
      hasPart = true;
    }
  }
  if (hasPart) {
    parts.push(current);
  }
  return parts.map((part) => fillPlaceholders(part, values));
};

const CMD_SPECIAL = /[&|<>^%!"()\r\n]/;

export const findUnsafeValue = (
  commandLine: string,
  values: PlaceholderValues,
  platform: NodeJS.Platform = process.platform,
): { key: string; value: string } | undefined => {
  const [command] = splitCommandLine(commandLine, values);

  if (platform !== 'win32' || !command || !/^cmd(\.exe)?$/i.test(path.win32.basename(command))) {
    return undefined;
  }
  const key = Object.keys(values).find((each) => commandLine.includes(`{${each}}`) && CMD_SPECIAL.test(values[each]));

  return key === undefined ? undefined : { key, value: values[key] };
};

export const toProgramCommand = (commandLine: string, values: PlaceholderValues): ProgramCommand => {
  const [command, ...args] = splitCommandLine(commandLine, values);

  if (!command) {
    throw new Error(l10n.t('The command line names no program'));
  }
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(command)) {
    const first = Object.keys(values)[0] ?? 'file';

    throw new Error(l10n.t('{0} is a script; start it as cmd /c "{1}" "{2}"', command, command, `{${first}}`));
  }
  const unsafe = findUnsafeValue(commandLine, values);

  if (unsafe) {
    throw new Error(l10n.t('{{0}} is {1}, which cmd would read as commands; start the program itself rather than through cmd /c', unsafe.key, unsafe.value));
  }
  return { command, args };
};

export const launchProgram = ({ command, args, env }: ProgramCommand, cwd: string): Promise<void> =>
  new Promise((resolve, reject) => {
    if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(command)) {
      reject(new Error(l10n.t('{0} is a script, which Windows starts only through cmd; pick the program it starts instead', command)));
      return;
    }
    const child = spawn(command, [...args], { cwd, detached: true, stdio: 'ignore', windowsHide: false, env: env ? { ...process.env, ...env } : undefined });

    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
