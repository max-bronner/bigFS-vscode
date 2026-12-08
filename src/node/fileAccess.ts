import { spawn } from 'child_process';
import { randomBytes } from 'crypto';
import { lstat, open, readdir, realpath, unlink } from 'fs/promises';
import path from 'path';
import { isGameArchiveBelow } from '../game/install/gameArchives';
import { detectInstallKind } from '../game/install/installLayers';
import { ensureCreatedFileChangeable } from './createdFileAccess';
import { SID_PATTERN } from './windowsUser';
import type { WindowsUser } from './windowsUser';
import { WriteRefusedError } from './writeRefusedError';
import { l10n } from '../core/l10n';

export type AccessChange = 'grant' | 'revoke';

export interface AccessPlan {
  change: AccessChange;
  files: string[];
  folders: string[];
}

export interface MissingAccess {
  file: boolean;
  folder: boolean;
}

export interface GrantedAccess {
  files: string[];
  folders: string[];
}

const isSamePath = (a: string, b: string): boolean =>
  path.win32.resolve(a).toLowerCase() === path.win32.resolve(b).toLowerCase();

export const recordAccessPlan = (held: GrantedAccess, plan: AccessPlan): GrantedAccess => {
  const merge = (kept: readonly string[], changed: readonly string[]): string[] => {
    const others = kept.filter((each) => !changed.some((target) => isSamePath(each, target)));

    return plan.change === 'grant' ? [...others, ...changed] : others;
  };

  return { files: merge(held.files, plan.files), folders: merge(held.folders, plan.folders) };
};

export type AccessObstacle = 'busy' | 'readOnlyAttribute';

const UNSAFE_CHARACTERS = /["%*?<>|\u0000-\u001f]/;

const PROGRAM_FILE =
  /\.(exe|dll|asi|com|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|hta|msi|msp|msc|scr|sys|drv|efi|ocx|cpl|lnk|pif|url|scf|reg|flt|m3d)$/i;

export const MAX_ELEVATED_COMMAND_LENGTH = 15000;

const CANCELLED = 'cancelled';

const LINK_EXIT_CODE = 1921;

const buildElevatedScript = (data: string): string =>
  [
    "$ErrorActionPreference = 'Stop'",
    `$job = ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}')))`,
    'for ($index = 0; $index -lt @($job.calls).Count; $index++) {',
    '  $arguments = @($job.calls)[$index]',
    '  $target = Get-Item -LiteralPath @($job.targets)[$index] -Force',
    `  if ($target.Attributes -band [IO.FileAttributes]::ReparsePoint) { exit ${LINK_EXIT_CODE} }`,
    '  $process = Start-Process -FilePath $job.icacls -ArgumentList ([string[]] $arguments) -WindowStyle Hidden -Wait -PassThru',
    '  if ($process.ExitCode -ne 0) { exit $process.ExitCode }',
    '}',
    'exit 0',
  ].join('\n');

const ELEVATE_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  'try {',
  "  $arguments = @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', $env:BIGFS_ELEVATED_COMMAND)",
  '  $process = Start-Process -FilePath $env:BIGFS_POWERSHELL -ArgumentList $arguments -Verb RunAs -WindowStyle Hidden -Wait -PassThru',
  "  [Console]::Out.WriteLine('exit:' + $process.ExitCode)",
  '} catch {',
  '  $cancelled = (New-Object System.ComponentModel.Win32Exception 1223).Message',
  `  if ($_.Exception.Message.Contains($cancelled)) { [Console]::Out.WriteLine('${CANCELLED}') }`,
  "  else { [Console]::Out.WriteLine('failed:' + $_.Exception.Message) }",
  '}',
].join('\n');

export interface ProcessLaunch {
  command: string;
  args: string[];
  env: Record<string, string>;
}

export type LaunchRunner = (launch: ProcessLaunch) => Promise<string>;

export type AccessResult =
  | { kind: 'changed' }
  | { kind: 'cancelled' }
  | { kind: 'failed'; message: string };

export interface AccessHost {
  run: LaunchRunner;
  systemRoot: string;
}

const isInsideFolder = (candidate: string, folder: string): boolean => {
  const relative = path.win32.relative(
    path.win32.resolve(folder).toLowerCase(),
    path.win32.resolve(candidate).toLowerCase(),
  );

  return !relative.startsWith('..') && !path.win32.isAbsolute(relative);
};

export const findInstallFolderOf = (
  filePath: string,
  installFolders: readonly string[],
): string | undefined =>
  installFolders
    .filter((folder) => folder && isInsideFolder(filePath, folder))
    .sort((a, b) => b.length - a.length)[0];

export const isProgramFile = (filePath: string): boolean => PROGRAM_FILE.test(filePath);

export const findGrantableFile = (
  error: unknown,
  installFolders: readonly string[],
  isReadOnly: (filePath: string) => boolean,
  platform: NodeJS.Platform = process.platform,
): string | undefined => {
  if (platform !== 'win32' || !(error instanceof WriteRefusedError) || !error.filePath) {
    return undefined;
  }

  const { filePath } = error;

  return findInstallFolderOf(filePath, installFolders) &&
    !isProgramFile(filePath) &&
    !isGameArchiveBelow(filePath, installFolders) &&
    !isReadOnly(filePath)
    ? filePath
    : undefined;
};

const checkPath = (target: string): string | undefined => {
  if (!/^[A-Za-z]:\\/.test(target) || !path.win32.isAbsolute(target)) {
    return l10n.t('"{0}" is not a full path on a drive.', target);
  }

  if (UNSAFE_CHARACTERS.test(target)) {
    return l10n.t('"{0}" has a character bigFS does not hand to Windows (a quote, %, a line break or one Windows paths cannot hold).', target);
  }

  if (target.includes(':', 2)) {
    return l10n.t('"{0}" has a colon after the drive, which names a stream of a file; bigFS does not change it.', target);
  }

  if (target.split('\\').some((part) => /[. ]$/.test(part))) {
    return l10n.t('"{0}" has a part ending in a dot or a space, which Windows drops to reach another name; bigFS does not change it.', target);
  }

  const resolved = path.win32.resolve(target);

  return path.win32.dirname(resolved) === resolved
    ? l10n.t('"{0}" is a whole drive; bigFS only changes a file and its folder.', target)
    : undefined;
};

export type TargetCheck = { kind: 'allowed'; path: string } | { kind: 'refused'; reason: string };

type PlaceCheck = { kind: 'allowed'; path: string; install: string } | { kind: 'refused'; reason: string };

const refuse = (reason: string): { kind: 'refused'; reason: string } => ({ kind: 'refused', reason });

const findDiskPath = async (target: string): Promise<string | undefined> => {
  const real = await realpath(target).catch((error: NodeJS.ErrnoException) => error);

  if (typeof real === 'string') {
    return real;
  }

  if (real.code !== 'ENOENT') {
    return undefined;
  }

  const folder = await realpath(path.win32.dirname(target)).catch(() => undefined);

  return folder && path.win32.join(folder, path.win32.basename(target));
};

const describeIndirectPath = (target: string): string =>
  l10n.t('"{0}" is reached through a link, a junction or a short name, so a permission on it could reach another file; bigFS does not change it.', target);

const checkInstallPlace = async (target: string, installFolders: readonly string[]): Promise<PlaceCheck> => {
  const pathRefusal = checkPath(target);

  if (pathRefusal) {
    return refuse(pathRefusal);
  }

  const install = findInstallFolderOf(target, installFolders);

  if (!install) {
    return refuse(l10n.t('"{0}" is not in a game install folder bigFS knows; only files there are offered.', target));
  }

  const diskInstall = await realpath(install).catch(() => undefined);
  const names = diskInstall && (await readdir(diskInstall).catch(() => undefined));

  if (!diskInstall || !names || detectInstallKind(names) === 'mod') {
    return refuse(l10n.t('"{0}" holds no game executable, so bigFS does not take it for a game install folder.', install));
  }

  const diskTarget = await findDiskPath(target);

  if (!diskTarget) {
    return refuse(l10n.t('The folder of "{0}" is not there.', target));
  }

  const given = path.win32.relative(path.win32.resolve(install), path.win32.resolve(target));
  const onDisk = path.win32.relative(diskInstall, diskTarget);

  if (given.toLowerCase() !== onDisk.toLowerCase()) {
    return refuse(describeIndirectPath(target));
  }

  const diskRefusal = checkPath(diskTarget);

  return diskRefusal ? refuse(diskRefusal) : { kind: 'allowed', path: diskTarget, install: diskInstall };
};

const refuseFileKind = (filePath: string, installFolders: readonly string[]): string | undefined => {
  const name = path.win32.basename(filePath);

  if (isProgramFile(filePath)) {
    return l10n.t('{0} is a program or library; bigFS never asks to change those.', name);
  }

  return isGameArchiveBelow(filePath, installFolders)
    ? l10n.t('{0} came with the game; bigFS never asks to change the game\'s own archives.', name)
    : undefined;
};

export const checkGrantTarget = async (
  filePath: string,
  installFolders: readonly string[],
): Promise<TargetCheck> => {
  const kindRefusal = refuseFileKind(filePath, installFolders);

  if (kindRefusal) {
    return refuse(kindRefusal);
  }

  const place = await checkInstallPlace(filePath, installFolders);

  if (place.kind === 'refused') {
    return place;
  }

  const diskRefusal = refuseFileKind(place.path, [...installFolders, place.install]);

  if (diskRefusal) {
    return refuse(diskRefusal);
  }

  const stats = await lstat(place.path).catch(() => undefined);

  return stats && (stats.isSymbolicLink() || !stats.isFile() || stats.nlink > 1)
    ? refuse(
        l10n.t('{0} is a link or has other names on the disk, so a permission on it could reach another file; bigFS does not change it.', path.win32.basename(filePath)),
      )
    : { kind: 'allowed', path: place.path };
};

export const checkRevokeTarget = async (target: string, recorded: readonly string[]): Promise<TargetCheck> => {
  const pathRefusal = checkPath(target);

  if (pathRefusal) {
    return refuse(pathRefusal);
  }

  if (!recorded.some((held) => isSamePath(held, target))) {
    return refuse(l10n.t('"{0}" is not one bigFS gave permissions on.', target));
  }

  const resolved = path.win32.resolve(target);
  const [stats, diskTarget] = await Promise.all([
    lstat(resolved).catch(() => undefined),
    realpath(resolved).catch(() => resolved),
  ]);

  return stats?.isSymbolicLink() || diskTarget.toLowerCase() !== resolved.toLowerCase()
    ? refuse(describeIndirectPath(target))
    : { kind: 'allowed', path: diskTarget };
};

export const canCreateIn = async (folder: string): Promise<boolean> => {
  const probe = path.join(folder, `.bigfs-write-check-${randomBytes(6).toString('hex')}`);

  try {
    await (await open(probe, 'wx')).close();
  } catch {
    return false;
  }

  await ensureCreatedFileChangeable(probe);
  await unlink(probe).catch(() => undefined);

  return true;
};

export const findMissingAccess = async (
  filePath: string,
  canCreate: (folder: string) => Promise<boolean> = canCreateIn,
): Promise<MissingAccess | AccessObstacle> => {
  let isFileMissing = false;

  try {
    await (await open(filePath, 'r+')).close();
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;

    if (code === 'EBUSY') {
      return 'busy';
    }

    if (code === 'EPERM' || code === 'EACCES') {
      const stats = await lstat(filePath).catch(() => undefined);

      if (stats && !(stats.mode & 0o200)) {
        return 'readOnlyAttribute';
      }

      isFileMissing = true;
    }
  }

  return {
    file: isFileMissing,
    folder: !(await canCreate(path.dirname(filePath))),
  };
};

export const planGrant = (filePath: string, missing: MissingAccess): AccessPlan => ({
  change: 'grant',
  files: missing.file ? [path.win32.resolve(filePath)] : [],
  folders: missing.folder ? [path.win32.dirname(path.win32.resolve(filePath))] : [],
});

export const quoteWindowsArgument = (argument: string): string =>
  `"${argument
    .replace(/(\\*)"/g, '$1$1\\"')
    .replace(/(\\+)$/, '$1$1')}"`;

export const buildIcaclsCalls = ({ change, files, folders }: AccessPlan, sid: string): string[][] => {
  if (!SID_PATTERN.test(sid)) {
    throw new Error(l10n.t('"{0}" is not a Windows security identifier.', sid));
  }

  const call = (target: string, right: string): string[] =>
    change === 'grant'
      ? [path.win32.resolve(target), '/grant', `*${sid}:${right}`]
      : [path.win32.resolve(target), '/remove:g', `*${sid}`];

  return [...folders.map((folder) => call(folder, '(WD)')), ...files.map((file) => call(file, 'M'))];
};

const encodeCommand = (script: string): string => Buffer.from(script, 'utf16le').toString('base64');

export const buildElevatedLaunch = (
  calls: readonly (readonly string[])[],
  systemRoot: string,
): ProcessLaunch => {
  const powershell = path.win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const data = Buffer.from(
    JSON.stringify({
      icacls: path.win32.join(systemRoot, 'System32', 'icacls.exe'),
      calls: calls.map((args) => args.map(quoteWindowsArgument)),
      targets: calls.map(([target]) => target),
    }),
    'utf8',
  ).toString('base64');

  return {
    command: powershell,
    args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ELEVATE_SCRIPT],
    env: {
      BIGFS_POWERSHELL: powershell,
      BIGFS_ELEVATED_COMMAND: encodeCommand(buildElevatedScript(data)),
    },
  };
};

export const runLaunch: LaunchRunner = (launch) =>
  new Promise((resolve, reject) => {
    const child = spawn(launch.command, launch.args, {
      env: { ...process.env, ...launch.env },
      windowsHide: true,
    });
    let stdout = '';

    child.stdout.on('data', (data: Buffer) => (stdout += data.toString()));
    child.once('error', reject);
    child.once('close', () => resolve(stdout));
  });

const readOutcome = (stdout: string): AccessResult => {
  const line = stdout.trim().split(/\r?\n/).pop() ?? '';
  const exit = /^exit:(-?\d+)$/.exec(line);

  if (exit) {
    const code = Number(exit[1]);

    if (code === LINK_EXIT_CODE) {
      return { kind: 'failed', message: l10n.t('A file or folder became a link before Windows changed it, so bigFS stopped there.') };
    }

    return code === 0
      ? { kind: 'changed' }
      : { kind: 'failed', message: l10n.t('icacls failed with exit code {0}.', exit[1]) };
  }

  if (line === CANCELLED) {
    return { kind: 'cancelled' };
  }

  return {
    kind: 'failed',
    message: line.startsWith('failed:')
      ? line.slice('failed:'.length).trim()
      : l10n.t('Windows PowerShell did not start icacls.'),
  };
};

export const applyAccessPlan = async (
  plan: AccessPlan,
  user: WindowsUser,
  allowed: readonly string[],
  host: AccessHost,
): Promise<AccessResult> => {
  if (!plan.folders.length && !plan.files.length) {
    return { kind: 'failed', message: l10n.t('There was nothing to change.') };
  }

  const check = (target: string, isFile: boolean): Promise<TargetCheck> =>
    plan.change === 'revoke'
      ? checkRevokeTarget(target, allowed)
      : isFile
        ? checkGrantTarget(target, allowed)
        : checkInstallPlace(target, allowed);
  const onDisk: AccessPlan = { change: plan.change, files: [], folders: [] };

  for (const [targets, isFile] of [[plan.folders, false], [plan.files, true]] as const) {
    for (const target of targets) {
      const checked = await check(target, isFile);

      if (checked.kind === 'refused') {
        return { kind: 'failed', message: checked.reason };
      }

      (isFile ? onDisk.files : onDisk.folders).push(checked.path);
    }
  }

  const launch = buildElevatedLaunch(buildIcaclsCalls(onDisk, user.sid), host.systemRoot);

  if (launch.env.BIGFS_ELEVATED_COMMAND.length > MAX_ELEVATED_COMMAND_LENGTH) {
    return { kind: 'failed', message: l10n.t('That is too many files for one administrator prompt; pick fewer.') };
  }

  return readOutcome(await host.run(launch));
};
