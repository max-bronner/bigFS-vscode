import { open } from 'fs/promises';
import path from 'path';
import { l10n } from '../core/l10n';

const REFUSAL_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

export class WriteRefusedError extends Error {
  constructor(
    message: string,
    public readonly filePath?: string,
  ) {
    super(message);
    this.name = '';
  }
}

const isHeldByAnotherProgram = async (filePath: string): Promise<boolean> => {
  try {
    await (await open(filePath, 'r+')).close();

    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EBUSY';
  }
};

const shortenFolder = (folder: string): string => {
  const name = path.basename(folder);

  return name && name !== folder ? `…${path.sep}${name}` : folder;
};

const isWriteTo = (error: NodeJS.ErrnoException & { dest?: string }, filePath: string): boolean => {
  const written = error.dest ?? error.path;
  const fold = (text: string) => (process.platform === 'win32' ? text.toLowerCase() : text);

  return (
    written !== undefined &&
    (fold(written) === fold(filePath) || fold(written).startsWith(fold(`${filePath}.`)))
  );
};

export const toWriteRefusedError = async (
  error: unknown,
  filePath: string,
): Promise<unknown> => {
  const failure = (error ?? {}) as NodeJS.ErrnoException;
  const { code, syscall } = failure;

  if (!code || !REFUSAL_CODES.has(code) || !isWriteTo(failure, filePath)) {
    return error;
  }

  const name = path.basename(filePath);
  const isBusy =
    code === 'EBUSY' ||
    (syscall === 'rename' && (await isHeldByAnotherProgram(filePath)));

  if (isBusy) {
    return new WriteRefusedError(
      l10n.t('{0} is open in another program (the game?); close it and try again. Nothing was changed.', name),
    );
  }

  return createPermissionRefusal(filePath);
};

export const createPermissionRefusal = (filePath: string): WriteRefusedError => {
  const name = path.basename(filePath);
  const folder = shortenFolder(path.dirname(filePath));
  const advice =
    process.platform === 'win32'
      ? l10n.t('Windows doesn\'t allow writing {0} in "{1}". Nothing was changed. Run VS Code as administrator, give your user write access to the file or its folder, or keep the mod outside Program Files.', name, folder)
      : l10n.t('The system doesn\'t allow writing {0} in "{1}". Nothing was changed. Give your user write access to the file or its folder, or keep the mod in a folder you own.', name, folder);

  return new WriteRefusedError(advice, filePath);
};
