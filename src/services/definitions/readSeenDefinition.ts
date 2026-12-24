import * as vscode from 'vscode';
import { toCanonicalNamespace } from '../../formats/ini/sageReferenceFields';
import type { ObjectSnapshot } from '../../game/objects/objectBlockEdits';
import type { ArchiveModel } from '../archives/archiveModel';
import { getGamePath } from '../archives/findFileVersions';
import type { SageIniIndex } from '../ini/sageIniIndex';
import type { ParseCache } from '../ini/workspaceText';

export interface SeenDefinition {
  namespace: string;
  name: string;
  uri: vscode.Uri;
  path: string;
  snapshot: ObjectSnapshot;
}

export const readSeenDefinition = async (
  { archives, index, parses }: { archives: ArchiveModel; index: SageIniIndex; parses: ParseCache },
  namespace: string,
  name: string,
  from: vscode.Uri,
): Promise<SeenDefinition | string> => {
  const [definition] = namespace.split('|').flatMap((each) => index.findDefinitions(each, name, from));
  const file = definition && (await parses.getFile(definition.uri));
  const block = file?.parsed.blocks.find(
    (each) => each.startLine === definition.line && each.name?.split(/\s+/)[0].toLowerCase() === name.toLowerCase(),
  );

  return file && block
    ? {
        namespace: toCanonicalNamespace(definition.keyword),
        name: definition.name,
        uri: definition.uri,
        path: getGamePath(archives, definition.uri) ?? definition.uri.path,
        snapshot: { startLine: block.startLine, lines: file.lines.slice(block.startLine, block.endLine + 1) },
      }
    : vscode.l10n.t('No {0} named {1} is defined', namespace, name);
};
