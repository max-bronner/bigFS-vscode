import * as vscode from 'vscode';
import { decodeIniText } from '../../core/windows1252';
import { isFragmentPath, parseSageIni } from '../../formats/ini/sageIniParser';
import type { SageDocument } from '../../formats/ini/sageIniParser';
import type { SageIniDocuments } from './sageIniDocuments';

export const findOpenDocument = (
  uri: vscode.Uri,
): vscode.TextDocument | undefined => {
  const key = uri.toString();

  return vscode.workspace.textDocuments.find(
    (document) => document.uri.toString() === key,
  );
};

export const readWorkspaceText = async (uri: vscode.Uri): Promise<string> =>
  findOpenDocument(uri)?.getText() ??
  decodeIniText(await vscode.workspace.fs.readFile(uri));

export const readWorkspaceLines = async (uri: vscode.Uri): Promise<string[]> =>
  (await readWorkspaceText(uri)).split(/\r?\n/);

export const createLineCache = ({ isForgiving = false }: { isForgiving?: boolean } = {}): ((uri: vscode.Uri) => Promise<string[]>) => {
  const files = new Map<string, Promise<string[]>>();

  return (uri) => {
    const key = uri.toString();
    let lines = files.get(key);

    if (!lines) {
      lines = isForgiving ? readWorkspaceLines(uri).catch(() => []) : readWorkspaceLines(uri);
      files.set(key, lines);
    }
    return lines;
  };
};

export interface ParsedFile {
  lines: string[];
  parsed: SageDocument;
}

export interface ParseCache {
  get(uri: vscode.Uri): Promise<SageDocument | undefined>;
  getFile(uri: vscode.Uri): Promise<ParsedFile | undefined>;
  delete(uri: vscode.Uri): void;
  clear(): void;
}

export const createParseCache = (documents: SageIniDocuments): ParseCache => {
  const parses = new Map<string, Promise<ParsedFile | undefined>>();

  const getFile = (uri: vscode.Uri) => {
    const key = uri.toString();
    let parse = parses.get(key);

    if (!parse) {
      parse = (async () => {
        const open = findOpenDocument(uri);

        if (open) {
          const lines = open.getText().split(/\r?\n/);

          return { lines, parsed: await documents.parse(open) };
        }

        const lines = decodeIniText(
          await vscode.workspace.fs.readFile(uri),
        ).split(/\r?\n/);

        return {
          lines,
          parsed: parseSageIni(lines, await documents.getSchema(), {
            isFragment: isFragmentPath(uri.path),
          }),
        };
      })().catch(() => {
        parses.delete(key);
        return undefined;
      });
      parses.set(key, parse);
    }
    return parse;
  };

  return {
    get: async (uri) => (await getFile(uri))?.parsed,
    getFile,
    delete(uri) {
      parses.delete(uri.toString());
    },
    clear() {
      parses.clear();
    },
  };
};
