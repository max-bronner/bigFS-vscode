import type { Uri } from 'vscode';
import { getFileName } from '../../core/paths';
import { l10n } from '../../core/l10n';

export interface UnresolvedReferenceLookup {
  findDefinitions(namespace: string, name: string, from?: Uri): readonly { uri: Uri }[];
  findReplacement(uri: Uri, from: Uri): Uri | undefined;
  describeOrigin(uri: Uri): string;
}

export const explainUnresolvedReference = (
  lookup: UnresolvedReferenceLookup,
  name: string,
  namespaces: readonly string[],
  from: Uri,
): string => {
  const [unloaded] = namespaces.flatMap((namespace) => lookup.findDefinitions(namespace, name, from));

  if (unloaded) {
    return l10n.t('\'{0}\' is defined only in {1}, a file the game never loads', name, getFileName(unloaded.uri.path));
  }

  for (const { uri } of namespaces.flatMap((namespace) => lookup.findDefinitions(namespace, name))) {
    const replacement = lookup.findReplacement(uri, from);

    if (replacement) {
      return l10n.t('\'{0}\' is defined only in a copy of {1} that the one in {2} replaces', name, getFileName(uri.path), lookup.describeOrigin(replacement));
    }
  }
  return l10n.t('No {0} named \'{1}\' is defined in the workspace', namespaces.join(' or '), name);
};
