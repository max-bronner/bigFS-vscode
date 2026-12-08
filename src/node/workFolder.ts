import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';

const OWNER_FILE = 'bigfs-owner.json';
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: unknown }).code === 'EPERM';
  }
};

export const createWorkFolder = async (prefix: string, root = os.tmpdir()): Promise<string> => {
  const work = await mkdtemp(path.join(root, prefix));

  await writeFile(path.join(work, OWNER_FILE), JSON.stringify({ pid: process.pid }));
  return work;
};

export const removeWorkFolder = async (work: string, prefix: string): Promise<void> => {
  if (path.basename(work).startsWith(prefix)) {
    await rm(work, { recursive: true, force: true }).catch(() => undefined);
  }
};

const readOwner = async (work: string): Promise<number | undefined> => {
  try {
    const { pid } = JSON.parse(await readFile(path.join(work, OWNER_FILE), 'utf8')) as { pid?: unknown };

    return typeof pid === 'number' && Number.isInteger(pid) && pid > 0 ? pid : undefined;
  } catch {
    return undefined;
  }
};

export const cleanOldWorkFolders = async (
  prefix: string,
  root = os.tmpdir(),
  now = Date.now(),
  isOwnerRunning: (pid: number) => boolean = isRunning,
): Promise<string[]> => {
  const removed: string[] = [];
  const names = await readdir(root).catch(() => [] as string[]);

  for (const name of names.filter((each) => each.startsWith(prefix))) {
    const work = path.join(root, name);
    const info = await stat(work).catch(() => undefined);

    if (!info?.isDirectory() || now - info.mtimeMs < MAX_AGE_MS) {
      continue;
    }
    const owner = await readOwner(work);

    if (owner !== undefined && (owner === process.pid || isOwnerRunning(owner))) {
      continue;
    }
    await removeWorkFolder(work, prefix);
    removed.push(work);
  }
  return removed;
};
