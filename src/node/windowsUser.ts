import { execFile } from 'child_process';
import path from 'path';

export interface WindowsUser {
  name: string;
  sid: string;
}

export const SID_PATTERN = /^S-1-\d+(-\d+)+$/;

export const parseWhoAmI = (stdout: string): WindowsUser | undefined => {
  const match = /^"([^"]+)","([^"]+)"\s*$/m.exec(stdout.trim());

  return match && SID_PATTERN.test(match[2])
    ? { name: match[1], sid: match[2] }
    : undefined;
};

export const getSystemRoot = (env: NodeJS.ProcessEnv): string => {
  const root = env.SystemRoot ?? env.SYSTEMROOT ?? '';

  return /^[A-Za-z]:\\[^"%\u0000-\u001f]*$/.test(root) ? root : 'C:\\Windows';
};

export const readWindowsUser = (systemRoot: string): Promise<WindowsUser | undefined> =>
  new Promise((resolve) => {
    execFile(
      path.win32.join(systemRoot, 'System32', 'whoami.exe'),
      ['/user', '/fo', 'csv', '/nh'],
      { windowsHide: true },
      (error, stdout) => resolve(error ? undefined : parseWhoAmI(stdout)),
    );
  });

let currentUser: Promise<WindowsUser | undefined> | undefined;

export const getWindowsUser = (): Promise<WindowsUser | undefined> => {
  const read = (currentUser ??= readWindowsUser(getSystemRoot(process.env)));

  void read.then((user) => {
    if (!user && currentUser === read) {
      currentUser = undefined;
    }
  });

  return read;
};
