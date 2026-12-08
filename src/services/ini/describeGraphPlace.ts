import * as vscode from 'vscode';
import type { GraphPlace } from '../../game/objects/objectGraph';
import type { ArchiveModel } from '../archives/archiveModel';

export const describeGraphPlace = (
  archives: Pick<ArchiveModel, 'isReadOnlyUri'>,
  uri: vscode.Uri,
  line: number,
  thisFile?: vscode.Uri,
): GraphPlace => ({
  uri: uri.toString(),
  line,
  kind: uri.toString() === thisFile?.toString() ? 'thisFile' : uri.scheme === 'file' ? 'looseFile' : 'archive',
  path: uri.scheme === 'file' ? vscode.workspace.asRelativePath(uri) : uri.path.replace(/^\//, ''),
  isReadOnly: archives.isReadOnlyUri(uri),
});
