import { mkdir, rm } from 'fs/promises';
import path from 'path';
import { writeFileAtomically } from './writeFileAtomically';

export const replaceFile = async (filePath: string, content: Uint8Array | undefined): Promise<void> => {
  if (content) {
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFileAtomically(filePath, content);
  } else {
    await rm(filePath, { force: true });
  }
};
