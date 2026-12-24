import * as vscode from 'vscode';
import type { FileEdit } from '../core/fileEdits';

export const saveDocuments = async (edits: readonly FileEdit[]): Promise<void> => {
  const uris = new Set(edits.filter((each) => each.kind === 'edit').map((each) => each.uri));

  for (const uri of uris) {
    const document = await vscode.workspace.openTextDocument(vscode.Uri.parse(uri));

    if (document.isDirty && !(await document.save())) {
      void vscode.window.showWarningMessage(vscode.l10n.t('{0} was changed but not saved: save it in the text editor', vscode.workspace.asRelativePath(document.uri)));
    }
  }
};
