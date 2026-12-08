import { readFile, stat } from 'fs/promises';
import path from 'path';
import { l10n } from '../core/l10n';

export const readBounded = async (filePath: string, maxBytes: number): Promise<Uint8Array> => {
  const { size } = await stat(filePath);

  if (size > maxBytes) {
    throw new Error(l10n.t('{0} is {1} MB, larger than any model', path.basename(filePath), Math.round(size / 1024 / 1024)));
  }
  return readFile(filePath);
};
