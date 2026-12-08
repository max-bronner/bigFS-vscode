import * as vscode from 'vscode';
import { formatCount } from '../core/messages';
import { partitionByExtension } from '../core/partitionByExtension';

export interface ConverterFiles {
  accepted: vscode.Uri[];
  skipped: string[];
}

const getFileName = (uri: vscode.Uri) => uri.path.slice(uri.path.lastIndexOf('/') + 1);

export const collectConverterFiles = async (
  given: readonly vscode.Uri[],
  {
    extensions,
    kind,
    canSelectFolders = false,
    active,
  }: {
    extensions: readonly string[];
    kind: string;
    canSelectFolders?: boolean;
    active?: vscode.Uri;
  },
): Promise<ConverterFiles | undefined> => {
  const fallback = active ? partitionByExtension([active], getFileName, extensions).accepted : [];
  const files = given.length
    ? given
    : fallback.length
      ? fallback
      : ((await vscode.window.showOpenDialog({
        canSelectMany: true,
        canSelectFiles: true,
        canSelectFolders,
        filters: { [kind]: [...extensions] },
        openLabel: vscode.l10n.t('Choose'),
      })) ?? []);

  if (!files.length) {
    return undefined;
  }

  const folders = canSelectFolders
    ? new Set(
        (
          await Promise.all(
            files.map(async (uri) =>
              (await Promise.resolve(vscode.workspace.fs.stat(uri)).then(
                ({ type }) => type & vscode.FileType.Directory,
                () => 0,
              ))
                ? uri.toString()
                : '',
            ),
          )
        ).filter(Boolean),
      )
    : new Set<string>();
  const sorted = partitionByExtension(
    files.filter((uri) => !folders.has(uri.toString())),
    getFileName,
    extensions,
  );
  const accepted = files.filter(
    (uri) => folders.has(uri.toString()) || sorted.accepted.includes(uri),
  );
  const { skipped } = sorted;

  if (!accepted.length) {
    void vscode.window.showWarningMessage(
      vscode.l10n.t('None of the {0} given is one of the {1} this converter takes.', formatCount(files.length, vscode.l10n.t('file'), vscode.l10n.t('files')), kind),
    );
    return undefined;
  }
  return {
    accepted,
    skipped: skipped.map((uri) => vscode.l10n.t('{0} (not one of the {1})', getFileName(uri), kind)),
  };
};
