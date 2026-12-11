import * as vscode from 'vscode';
import { encodeIniText, matchDocumentEncoding } from '../core/windows1252';

export type FileState = { text: string } | { bytes: Uint8Array };

export interface FileStateWrite {
  uri: vscode.Uri;
  state: FileState | undefined;
}

const findChangedLines = (before: readonly string[], after: readonly string[]): { head: number; tail: number } => {
  let head = 0;

  while (head < before.length && head < after.length && before[head] === after[head]) {
    head++;
  }

  let tail = 0;

  while (tail < before.length - head && tail < after.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) {
    tail++;
  }
  return { head, tail };
};

const isThere = (uri: vscode.Uri): Thenable<boolean> =>
  vscode.workspace.fs.stat(uri).then(
    () => true,
    () => false,
  );

export const writeFileStates = async (writes: readonly FileStateWrite[], label: string): Promise<boolean> => {
  const edit = new vscode.WorkspaceEdit();
  const metadata = { label, needsConfirmation: false };
  const toSave: vscode.TextDocument[] = [];

  for (const { uri, state } of writes) {
    if (!state) {
      edit.deleteFile(uri, { ignoreIfNotExists: true }, metadata);
      continue;
    }
    if ('bytes' in state || !(await isThere(uri))) {
      edit.createFile(uri, { overwrite: 'bytes' in state, contents: 'bytes' in state ? state.bytes : encodeIniText(state.text) }, metadata);
      continue;
    }

    const document = await vscode.workspace.openTextDocument(uri);
    const eol = document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
    const before = document.getText().split(/\r?\n/);
    const after = matchDocumentEncoding(state.text, document.encoding).split(/\r?\n/);
    const { head, tail } = findChangedLines(before, after);

    if (head === before.length && head === after.length) {
      continue;
    }

    const inserted = after.slice(head, after.length - tail);
    const isAtEnd = head + (before.length - head - tail) === before.length;
    const range = isAtEnd
      ? new vscode.Range(head, 0, before.length - 1, before[before.length - 1].length)
      : new vscode.Range(head, 0, before.length - tail, 0);
    const text = isAtEnd ? inserted.join(eol) : inserted.map((line) => line + eol).join('');

    if (isAtEnd && head > 0 && (head === before.length || !inserted.length)) {
      const end = new vscode.Position(before.length - 1, before[before.length - 1].length);

      edit.replace(uri, new vscode.Range(head - 1, before[head - 1].length, end.line, end.character), inserted.map((line) => eol + line).join(''), metadata);
    } else {
      edit.replace(uri, range, text, metadata);
    }
    if (!document.isDirty) {
      toSave.push(document);
    }
  }
  if (!(await vscode.workspace.applyEdit(edit))) {
    return false;
  }
  await Promise.all(toSave.map((document) => document.save()));
  return true;
};
