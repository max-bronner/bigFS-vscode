import { execFile } from 'child_process';
import { open } from 'fs/promises';
import path from 'path';
import { getSystemRoot, getWindowsUser } from './windowsUser';

export interface CreatedFileHost {
  platform: NodeJS.Platform;
  getSid: () => Promise<string | undefined>;
  grantModify: (filePath: string, sid: string) => Promise<void>;
}

const defaultHost: CreatedFileHost = {
  platform: process.platform,
  getSid: async () => (await getWindowsUser())?.sid,
  grantModify: (filePath, sid) =>
    new Promise((resolve) => {
      execFile(
        path.win32.join(getSystemRoot(process.env), 'System32', 'icacls.exe'),
        [filePath, '/grant', `*${sid}:M`],
        { windowsHide: true },
        () => resolve(),
      );
    }),
};

export const ensureCreatedFileChangeable = async (
  filePath: string,
  host: CreatedFileHost = defaultHost,
): Promise<void> => {
  if (host.platform !== 'win32') {
    return;
  }

  try {
    await (await open(filePath, 'r+')).close();
    return;
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;

    if (code !== 'EPERM' && code !== 'EACCES') {
      return;
    }
  }

  const sid = await host.getSid();

  if (sid) {
    await host.grantModify(filePath, sid);
  }
};
