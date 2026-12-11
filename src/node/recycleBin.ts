import { constants } from 'fs';
import { access, copyFile, link, mkdir, readdir, unlink } from 'fs/promises';
import path from 'path';
import { readBounded } from './readBounded';
import { toWriteRefusedError } from './writeRefusedError';

export interface RecycledFile {
  originalPath: string;
  deletedAt: number;
  recordPath: string;
  contentPath: string;
}

export type RestoreResult = 'restored' | 'taken' | 'gone';

const RECORD_HEADER_LENGTH = 24;

const MAX_RECORD_LENGTH = 128 * 1024;

const VERSION_1_PATH_LENGTH = 260;

const FILE_TIME_EPOCH_OFFSET = 11_644_473_600_000;

const CLOCK_TOLERANCE = 2000;

const readRecord = async (
  recordPath: string,
): Promise<Pick<RecycledFile, 'originalPath' | 'deletedAt'> | undefined> => {
  try {
    const record = Buffer.from(await readBounded(recordPath, MAX_RECORD_LENGTH));
    const version = Number(record.readBigUInt64LE(0));
    let pathField: Buffer;

    if (version === 2) {
      const start = RECORD_HEADER_LENGTH + 4;

      pathField = record.subarray(start, start + record.readUInt32LE(RECORD_HEADER_LENGTH) * 2);
    } else if (version === 1) {
      pathField = record.subarray(RECORD_HEADER_LENGTH, RECORD_HEADER_LENGTH + VERSION_1_PATH_LENGTH * 2);
    } else {
      return undefined;
    }

    const [originalPath] = pathField.toString('utf16le').split('\0');
    const deletedAt = Number(record.readBigInt64LE(16) / 10_000n) - FILE_TIME_EPOCH_OFFSET;

    return originalPath ? { originalPath, deletedAt } : undefined;
  } catch {
    return undefined;
  }
};

const listFolder = (folder: string): Promise<string[]> => readdir(folder).catch(() => []);

export const findRecycledFile = async (
  filePath: string,
  since: number,
  binFolder = path.join(path.parse(filePath).root, '$Recycle.Bin'),
): Promise<RecycledFile | undefined> => {
  const wanted = filePath.toLowerCase();
  const extension = path.extname(wanted);
  let latest: RecycledFile | undefined;

  for (const user of await listFolder(binFolder)) {
    const folder = path.join(binFolder, user);

    for (const name of await listFolder(folder)) {
      if (!name.startsWith('$I') || path.extname(name).toLowerCase() !== extension) {
        continue;
      }

      const recordPath = path.join(folder, name);
      const record = await readRecord(recordPath);

      if (
        record &&
        record.originalPath.toLowerCase() === wanted &&
        record.deletedAt >= since - CLOCK_TOLERANCE &&
        record.deletedAt > (latest?.deletedAt ?? -Infinity)
      ) {
        latest = { ...record, recordPath, contentPath: path.join(folder, `$R${name.slice(2)}`) };
      }
    }
  }

  return latest;
};

const moveWithoutOverwriting = async (from: string, to: string): Promise<boolean> => {
  try {
    await link(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw error;
    }

    await copyFile(from, to, constants.COPYFILE_EXCL);
  }

  return unlink(from).then(
    () => true,
    () => false,
  );
};

export const restoreRecycledFile = async (file: RecycledFile): Promise<RestoreResult> => {
  const record = await readRecord(file.recordPath);
  const holdsContent = await access(file.contentPath).then(
    () => true,
    () => false,
  );

  if (record?.originalPath !== file.originalPath || record.deletedAt !== file.deletedAt || !holdsContent) {
    return 'gone';
  }

  try {
    await mkdir(path.dirname(file.originalPath), { recursive: true });

    if (await moveWithoutOverwriting(file.contentPath, file.originalPath)) {
      await unlink(file.recordPath).catch(() => undefined);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      return 'taken';
    }

    throw await toWriteRefusedError(error, file.originalPath);
  }

  return 'restored';
};
