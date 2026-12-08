import * as vscode from 'vscode';
import { isLineEditUnchanged } from '../core/lineEdit';
import type { LineEdit } from '../core/lineEdit';
import { matchDocumentEncoding } from '../core/windows1252';

export type LineEditResult = 'applied' | 'unchanged' | 'stale' | 'failed';

export const applyLineEdit = async (
  document: vscode.TextDocument,
  version: number,
  edit: LineEdit,
): Promise<LineEditResult> => {
  if (document.isClosed || document.version !== version) {
    return 'stale';
  }
  const insert = edit.insert.map((text) => matchDocumentEncoding(text, document.encoding));

  if (isLineEditUnchanged(document.getText().split(/\r?\n/), { ...edit, insert })) {
    return 'unchanged';
  }

  const eol = document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
  const change = new vscode.WorkspaceEdit();

  change.replace(
    document.uri,
    new vscode.Range(edit.line, 0, edit.line + edit.remove, 0),
    insert.map((text) => text + eol).join(''),
  );
  return (await vscode.workspace.applyEdit(change)) ? 'applied' : 'failed';
};
