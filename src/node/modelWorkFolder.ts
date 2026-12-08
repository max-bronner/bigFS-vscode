import { mkdir } from 'fs/promises';
import os from 'os';
import path from 'path';
import { cleanOldWorkFolders, createWorkFolder, removeWorkFolder } from './workFolder';

const PREFIX = 'bigfs-model-';

export interface ModelWorkFolder {
  work: string;
  out: string;
}

export const createModelWorkFolder = async (root = os.tmpdir()): Promise<ModelWorkFolder> => {
  const work = await createWorkFolder(PREFIX, root);
  const out = path.join(work, 'out');

  await mkdir(out);
  return { work, out };
};

export const removeModelWorkFolder = (work: string): Promise<void> => removeWorkFolder(work, PREFIX);

export const cleanOldModelWorkFolders = (
  root = os.tmpdir(),
  now = Date.now(),
  isOwnerRunning?: (pid: number) => boolean,
): Promise<string[]> => cleanOldWorkFolders(PREFIX, root, now, isOwnerRunning);
