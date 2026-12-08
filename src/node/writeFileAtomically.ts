import { randomBytes } from 'crypto';
import { open, rename, unlink } from 'fs/promises';
import path from 'path';
import { ensureCreatedFileChangeable } from './createdFileAccess';
import { toWriteRefusedError } from './writeRefusedError';

const queued = new Map<string, Promise<void>>();

const toTargetKey = (filePath: string): string => {
  const resolved = path.resolve(filePath);

  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
};

const writeThroughTemporaryFile = async (
  filePath: string,
  content: Uint8Array,
): Promise<void> => {
  const tempPath = `${filePath}.${randomBytes(6).toString('hex')}.tmp`;
  const file = await open(tempPath, 'wx').catch(async (error: unknown) => {
    throw await toWriteRefusedError(error, filePath);
  });

  try {
    try {
      await file.writeFile(content);
      await file.sync();
    } finally {
      await file.close();
    }

    await ensureCreatedFileChangeable(tempPath);
    await rename(tempPath, filePath);
  } catch (error) {
    await ensureCreatedFileChangeable(tempPath).catch(() => undefined);
    await unlink(tempPath).catch(() => undefined);
    throw await toWriteRefusedError(error, filePath);
  }
};

export const writeFileAtomically = (
  filePath: string,
  content: Uint8Array,
): Promise<void> => {
  const key = toTargetKey(filePath);
  const write = (queued.get(key) ?? Promise.resolve())
    .catch(() => undefined)
    .then(() => writeThroughTemporaryFile(filePath, content));

  queued.set(key, write);

  const forget = () => {
    if (queued.get(key) === write) {
      queued.delete(key);
    }
  };

  write.then(forget, forget);

  return write;
};
