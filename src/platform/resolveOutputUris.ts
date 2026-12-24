import * as vscode from 'vscode';
import { formatCount } from '../core/messages';
import { isDroppedCopy } from './isDroppedCopy';

const getFileName = (uri: vscode.Uri) => uri.path.slice(uri.path.lastIndexOf('/') + 1);

export const confirmReplacing = async (outputs: readonly vscode.Uri[]): Promise<boolean> => {
  const existing = await Promise.all(
    outputs.map((uri) =>
      Promise.resolve(vscode.workspace.fs.stat(uri)).then(
        () => true,
        () => false,
      ),
    ),
  );
  const count = existing.filter(Boolean).length;

  if (
    count &&
    (await vscode.window.showWarningMessage(
      count === 1
        ? vscode.l10n.t('{0} already exists. Replace it?', getFileName(outputs[existing.indexOf(true)]))
        : vscode.l10n.t('{0} already there. Replace them?', formatCount(count, vscode.l10n.t('file'), vscode.l10n.t('files'))),
      { modal: true },
      vscode.l10n.t('Replace'),
    )) !== vscode.l10n.t('Replace')
  ) {
    return false;
  }
  return true;
};

export const resolveOutputUris = async (
  sources: readonly vscode.Uri[],
  names: readonly string[],
  output: unknown,
  canWriteBeside: (uri: vscode.Uri) => boolean,
): Promise<vscode.Uri[] | undefined> => {
  const isBeside = (uri: vscode.Uri) => output === 'beside' && canWriteBeside(uri) && !isDroppedCopy(uri);
  let folder: vscode.Uri | undefined;

  if (sources.some((uri) => !isBeside(uri))) {
    [folder] =
      (await vscode.window.showOpenDialog({
        canSelectFiles: false,
        canSelectFolders: true,
        openLabel: vscode.l10n.t('Write Here'),
        title: vscode.l10n.t('Folder for the converted files'),
        defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri,
      })) ?? [];
    if (!folder) {
      return undefined;
    }
  }

  const outputs = sources.map((uri, at) =>
    isBeside(uri)
      ? vscode.Uri.joinPath(uri, '..', names[at])
      : vscode.Uri.joinPath(folder!, names[at]),
  );
  const sourceByOutput = new Map<string, vscode.Uri>();

  for (const [at, uri] of outputs.entries()) {
    const key = uri.toString().toLowerCase();
    const earlier = sourceByOutput.get(key);

    if (earlier) {
      throw new Error(
        vscode.l10n.t('{0} and {1} would both be written as {2}. Convert them one at a time, or into different folders.', getFileName(earlier), getFileName(sources[at]), getFileName(uri)),
      );
    }
    sourceByOutput.set(key, sources[at]);
  }

  if (!(await confirmReplacing(outputs))) {
    return undefined;
  }
  return outputs;
};
