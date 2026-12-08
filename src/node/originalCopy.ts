import { randomBytes } from 'crypto';
import { existsSync } from 'fs';
import {
  constants,
  copyFile,
  link,
  open,
  readFile,
  rename,
  stat,
  unlink,
} from 'fs/promises';
import { ensureCreatedFileChangeable } from './createdFileAccess';
import { writeFileAtomically } from './writeFileAtomically';
import { toWriteRefusedError } from './writeRefusedError';
import { l10n } from '../core/l10n';

export const getOriginalPath = (filePath: string): string => `${filePath}.org`;

export const hasOriginal = (filePath: string): boolean =>
  existsSync(getOriginalPath(filePath));

export const getOriginalTime = async (filePath: string): Promise<number | undefined> => {
  try {
    return (await stat(getOriginalPath(filePath))).mtimeMs;
  } catch {
    return undefined;
  }
};

export type KeepResult = 'kept' | 'alreadyKept' | 'nothingToKeep';

const NO_HARD_LINK_CODES = ['EPERM', 'ENOTSUP', 'ENOSYS', 'EOPNOTSUPP'];

const hasCode = (error: unknown, code: string): boolean =>
  (error as NodeJS.ErrnoException | undefined)?.code === code;

export const keepOriginal = async (filePath: string): Promise<KeepResult> => {
  const originalPath = getOriginalPath(filePath);

  if (existsSync(originalPath)) {
    return 'alreadyKept';
  }

  const tempPath = `${originalPath}.${randomBytes(6).toString('hex')}.tmp`;

  try {
    try {
      await copyFile(filePath, tempPath, constants.COPYFILE_EXCL);
    } catch (error) {
      if (hasCode(error, 'ENOENT') && !existsSync(filePath)) {
        return 'nothingToKeep';
      }
      throw error;
    }

    await ensureCreatedFileChangeable(tempPath);

    const now = new Date();
    const copy = await open(tempPath, 'r+');

    try {
      await copy.utimes(now, now);
      await copy.sync();
    } finally {
      await copy.close();
    }

    try {
      await link(tempPath, originalPath);
    } catch (error) {
      if (hasCode(error, 'EEXIST')) {
        return 'alreadyKept';
      }
      if (!NO_HARD_LINK_CODES.some((code) => hasCode(error, code))) {
        throw error;
      }
      if (existsSync(originalPath)) {
        return 'alreadyKept';
      }
      await rename(tempPath, originalPath);
    }

    return 'kept';
  } finally {
    await ensureCreatedFileChangeable(tempPath).catch(() => undefined);
    await unlink(tempPath).catch(() => undefined);
  }
};

export const writeKeepingOriginal = async (
  filePath: string,
  content: Uint8Array,
  isKeepingOriginal: boolean,
  keep: (filePath: string) => Promise<KeepResult> = keepOriginal,
): Promise<KeepResult | undefined> => {
  const kept = isKeepingOriginal
    ? await keep(filePath).catch(async (error: unknown) => {
        throw await toWriteRefusedError(error, filePath);
      })
    : undefined;

  await writeFileAtomically(filePath, content);

  return kept;
};

export const restoreOriginal = async (
  filePath: string,
  isWhole: (content: Uint8Array) => boolean = () => true,
): Promise<void> => {
  const originalPath = getOriginalPath(filePath);
  const content = await readFile(originalPath);

  if (!content.length || !isWhole(content)) {
    throw new Error(
      l10n.t('{0} is empty or damaged, so it was not copied over {1}.', originalPath, filePath),
    );
  }

  await writeFileAtomically(filePath, content);
};
