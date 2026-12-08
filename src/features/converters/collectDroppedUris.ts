import * as vscode from 'vscode';
import { SCHEME } from '../../constants';
import { assignConverterFiles } from '../../core/assignConverterFiles';
import type { GivenConverterFile } from '../../core/assignConverterFiles';
import type { ConverterKind } from '../../core/converterFileTypes';
import { getFileName } from '../../core/paths';
import { readStrings } from '../../core/readStrings';
import { searchFolder } from '../../core/searchFolder';
import type { FolderEntry } from '../../core/searchFolder';
import { FOLDER_DEPTH, FOLDER_FILES } from '../../webview/converters/protocol';
import type { DropResult } from '../../webview/converters/protocol';

const SCHEMES = new Set(['file', SCHEME]);

const parseDropped = (uris: unknown, paths: unknown): { given: vscode.Uri[]; refused: string[] } => {
  const given = new Map<string, vscode.Uri>();
  const refused: string[] = [];

  for (const text of readStrings(uris).slice(0, FOLDER_FILES)) {
    let uri: vscode.Uri;

    try {
      uri = vscode.Uri.parse(text, true);
    } catch {
      refused.push(text);
      continue;
    }
    if (!SCHEMES.has(uri.scheme)) {
      refused.push(text);
      continue;
    }

    const written = uri.scheme === 'file' ? vscode.Uri.file(uri.fsPath) : uri;

    given.set(written.toString(), written);
  }
  for (const path of readStrings(paths).slice(0, FOLDER_FILES)) {
    const uri = vscode.Uri.file(path);

    given.set(uri.toString(), uri);
  }
  return { given: [...given.values()], refused };
};

const isFolder = (uri: vscode.Uri): Promise<boolean> =>
  Promise.resolve(vscode.workspace.fs.stat(uri)).then(
    ({ type }) => (type & vscode.FileType.Directory) !== 0,
    () => false,
  );

const readEntries = (folder: vscode.Uri): Promise<FolderEntry<vscode.Uri, vscode.Uri>[]> =>
  Promise.resolve(vscode.workspace.fs.readDirectory(folder)).then(
    (entries) =>
      entries.map(([name, type]) => {
        const uri = vscode.Uri.joinPath(folder, name);

        return type & vscode.FileType.Directory ? { name, folder: uri } : { name, file: uri };
      }),
    () => [],
  );

export const collectDroppedUris = async (
  uris: unknown,
  paths: unknown,
  listed: Readonly<Record<ConverterKind, readonly string[]>>,
  converter?: ConverterKind,
): Promise<DropResult> => {
  const { given, refused } = parseDropped(uris, paths);
  const files: GivenConverterFile<vscode.Uri>[] = [];
  let isCut = false;

  for (const uri of given) {
    if (files.length >= FOLDER_FILES) {
      isCut = true;
      break;
    }
    if (await isFolder(uri)) {
      const folder = getFileName(uri.path);
      const below = await searchFolder(uri, readEntries, FOLDER_DEPTH, FOLDER_FILES - files.length);

      isCut = below.isCut || isCut;
      for (const file of below.files) {
        files.push({ file, name: getFileName(file.path), key: file.toString(), folder });
      }
    } else {
      files.push({ file: uri, name: getFileName(uri.path), key: uri.toString() });
    }
  }

  const { added, skipped, duplicates } = assignConverterFiles(files, listed, converter);

  return {
    kind: 'dropResult',
    converter,
    added: [...added].map(([kind, taken]) => ({
      converter: kind,
      files: taken.map((uri) => ({ uri: uri.toString(), name: getFileName(uri.path) })),
    })),
    skipped,
    duplicates,
    isCut,
    refused,
  };
};
