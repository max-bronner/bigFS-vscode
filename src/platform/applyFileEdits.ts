import * as vscode from 'vscode';
import { findFileEditConflict } from '../core/fileEdits';
import type { FileEdit } from '../core/fileEdits';
import { isLineEditUnchanged } from '../core/lineEdit';
import { encodeIniText, matchDocumentEncoding } from '../core/windows1252';
import type { LineEditResult } from './applyLineEdit';

const NEW_FILE_EOL = '\r\n';

export const applyFileEdits = async (
  edits: readonly FileEdit[],
  label: string,
): Promise<LineEditResult> => {
  if (findFileEditConflict(edits)) {
    return 'failed';
  }

  const change = new vscode.WorkspaceEdit();
  const metadata = { label, needsConfirmation: false };
  let isChanging = false;
  const ordered = [
    ...edits.filter((each) => each.kind === 'create'),
    ...[...new Set(edits.map((each) => each.uri))].flatMap((uri) => edits.filter((each) => each.kind === 'edit' && each.uri === uri)),
  ];

  for (const each of ordered) {
    const uri = vscode.Uri.parse(each.uri);

    if (each.kind === 'create') {
      const exists = await vscode.workspace.fs.stat(uri).then(
        () => true,
        () => false,
      );

      if (exists) {
        return 'stale';
      }
      change.createFile(
        uri,
        { contents: encodeIniText(each.lines.join(NEW_FILE_EOL) + NEW_FILE_EOL) },
        metadata,
      );
      isChanging = true;
      continue;
    }

    const document = await vscode.workspace.openTextDocument(uri);

    if (document.isClosed || document.version !== each.version) {
      return 'stale';
    }

    const { line, remove } = each.edit;
    const insert = each.edit.insert.map((text) => matchDocumentEncoding(text, document.encoding));

    if (isLineEditUnchanged(document.getText().split(/\r?\n/), { line, remove, insert })) {
      continue;
    }

    const eol = document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';

    change.replace(
      uri,
      new vscode.Range(line, 0, line + remove, 0),
      insert.map((text) => text + eol).join(''),
      metadata,
    );
    isChanging = true;
  }
  if (!isChanging) {
    return 'unchanged';
  }
  return (await vscode.workspace.applyEdit(change)) ? 'applied' : 'failed';
};
