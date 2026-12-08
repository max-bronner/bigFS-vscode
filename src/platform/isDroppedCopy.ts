import os from 'os';
import path from 'path';
import type * as vscode from 'vscode';
import { DROPPED_COPY_PREFIX } from '../core/droppedCopyPrefix';

export const isDroppedCopy = (uri: vscode.Uri): boolean => {
  if (uri.scheme !== 'file') {
    return false;
  }

  const folder = path.dirname(uri.fsPath);
  const isSamePath = (a: string, b: string) =>
    process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;

  return (
    path.basename(folder).startsWith(DROPPED_COPY_PREFIX) &&
    isSamePath(path.resolve(path.dirname(folder)), path.resolve(os.tmpdir()))
  );
};
