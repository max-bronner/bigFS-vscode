import * as vscode from 'vscode';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import { isEditable, offerOverride } from '../../services/ini/archiveText';
import {
  getCoordsEdit,
  locateMappedImageBlock,
  readMappedImageBlock,
} from '../../formats/mappedImage/mappedImageEdit';
import { getMappedCoords } from '../../formats/mappedImage/mappedRegion';
import { applyRegionEdit } from './applyRegionEdit';
import type { MappedImageSource } from './mappedImageRegionId';

export const writeMappedImageRegion = async (
  archives: ArchiveModel,
  source: MappedImageSource,
  decoded: readonly [number, number],
  rect: readonly [number, number, number, number],
): Promise<boolean> => {
  if (!isEditable(archives, source.uri)) {
    await offerOverride(
      archives,
      [source.uri],
      vscode.l10n.t('This MappedImage is in a read-only archive. Override the file in a folder to edit its region.'),
    );
    return false;
  }

  const document = await vscode.workspace.openTextDocument(source.uri);
  const lines = document.getText().split(/\r?\n/);
  const header = locateMappedImageBlock(lines, source.name, source.line);
  const block =
    header === undefined ? undefined : readMappedImageBlock(lines, header);
  const edit =
    block &&
    getCoordsEdit(
      lines,
      header as number,
      getMappedCoords(block.image, decoded, {
        left: rect[0],
        top: rect[1],
        right: rect[2],
        bottom: rect[3],
      }),
    );

  if (!edit) {
    void vscode.window.showWarningMessage(
      vscode.l10n.t('{0} is no longer in {1}; open its texture again.', source.name, source.uri.path),
    );
    return false;
  }

  const change = new vscode.WorkspaceEdit();

  if (edit.insertsLine) {
    change.insert(
      source.uri,
      new vscode.Position(edit.line, 0),
      `${edit.text}${document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n'}`,
    );
  } else {
    change.replace(
      source.uri,
      new vscode.Range(edit.line, edit.start, edit.line, edit.end),
      edit.text,
    );
  }

  return applyRegionEdit(document, change, edit.line);
};
