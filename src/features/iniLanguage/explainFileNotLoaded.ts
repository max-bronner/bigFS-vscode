import type { Uri } from 'vscode';
import { getFileName } from '../../core/paths';
import { l10n } from '../../core/l10n';

export interface FileLoadLookup {
  isNeverLoaded(uri: Uri): boolean;
  findReplacement(uri: Uri): Uri | undefined;
  describeOrigin(uri: Uri): string;
}

export const explainFileNotLoaded = (lookup: FileLoadLookup, uri: Uri): string | undefined => {
  const replacement = lookup.findReplacement(uri);

  if (replacement) {
    return l10n.t('The game loads the copy of {0} in {1} instead of this one', getFileName(uri.path), lookup.describeOrigin(replacement));
  }
  if (lookup.isNeverLoaded(uri)) {
    return l10n.t('The game never loads {0}: the engine does not read it on its own, and no loaded file includes it', getFileName(uri.path));
  }
  return undefined;
};
