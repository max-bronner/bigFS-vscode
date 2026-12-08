import type { Uri } from 'vscode';
import { SCHEME } from '../../constants';
import { describeError } from '../../core/errors';
import { replaceFile } from '../../node/replaceFile';
import { WriteRefusedError } from '../../node/writeRefusedError';
import type { ArchiveModel } from '../../services/archives/archiveModel';

export interface FileToWrite {
  uri: Uri;
  content: Uint8Array | undefined;
}

export interface EditedFilesWrite {
  written: FileToWrite[];
  failed: { file: FileToWrite; reason: string }[];
}

export const writeEditedFiles = async (archives: ArchiveModel, files: readonly FileToWrite[]): Promise<EditedFilesWrite> => {
  const archived = files.filter((file) => file.uri.scheme === SCHEME);
  const kept = archived.filter((file): file is { uri: Uri; content: Uint8Array } => !!file.content);
  const written: FileToWrite[] = [];
  const failed: EditedFilesWrite['failed'] = [];

  if (kept.length) {
    await archives.writeFiles(kept);
    written.push(...kept);
  }
  for (const file of archived.filter((each) => !each.content)) {
    try {
      await archives.delete(file.uri);
      written.push(file);
    } catch (error) {
      if (error instanceof WriteRefusedError) {
        throw error;
      }
      if ((error as { code?: unknown }).code === 'FileNotFound') {
        written.push(file);
      } else {
        failed.push({ file, reason: describeError(error) });
      }
    }
  }
  for (const file of files.filter((each) => each.uri.scheme === 'file')) {
    if (file.content) {
      await replaceFile(file.uri.fsPath, file.content);
      written.push(file);
      continue;
    }
    try {
      await replaceFile(file.uri.fsPath, undefined);
      written.push(file);
    } catch (error) {
      failed.push({ file, reason: describeError(error) });
    }
  }
  return { written, failed };
};
