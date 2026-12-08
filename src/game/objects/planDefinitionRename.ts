import type { FileEdit } from '../../core/fileEdits';
import { findFileEditConflict } from '../../core/fileEdits';
import { l10n } from '../../core/l10n';
import { stripComment, tokenize } from '../../formats/ini/sageIniParser';
import { COPY_NAME_PATTERN } from './planDefinitionCopy';

export interface RenamedName {
  line: number;
  start: number;
  end: number;
}

export interface RenamedFile {
  uri: string;
  version: number;
  lines: readonly string[];
  names: readonly RenamedName[];
}

export const checkNewName = (
  name: string,
  oldName: string,
  namespace: string,
  isTaken: (name: string) => boolean,
): string | undefined =>
  !COPY_NAME_PATTERN.test(name)
    ? l10n.t('One word: letters, digits, _ . -')
    : name === oldName
      ? l10n.t('That is its name already')
      : name.toLowerCase() !== oldName.toLowerCase() && isTaken(name)
        ? l10n.t('A {0} named {1} exists already', namespace, name)
        : undefined;

export const findHeaderName = (lines: readonly string[], line: number): RenamedName | undefined => {
  const name = tokenize(stripComment(lines[line] ?? ''))[1];

  return name && { line, start: name.start, end: name.end };
};

export const planDefinitionRename = (files: readonly RenamedFile[], oldName: string, name: string): FileEdit[] | string => {
  if (!COPY_NAME_PATTERN.test(name)) {
    return l10n.t('{0} cannot be written as a name', name);
  }

  const edits: FileEdit[] = [];

  for (const file of files) {
    const byLine = new Map<number, RenamedName[]>();

    for (const each of file.names) {
      if (file.lines[each.line]?.slice(each.start, each.end).toLowerCase() !== oldName.toLowerCase()) {
        return l10n.t('The file changed since the graph was drawn');
      }
      byLine.set(each.line, [...(byLine.get(each.line) ?? []).filter((other) => other.start !== each.start), each]);
    }
    for (const [line, names] of byLine) {
      edits.push({
        kind: 'edit',
        uri: file.uri,
        version: file.version,
        edit: {
          line,
          remove: 1,
          insert: [[...names].sort((a, b) => b.start - a.start).reduce((text, each) => text.slice(0, each.start) + name + text.slice(each.end), file.lines[line])],
        },
      });
    }
  }
  return findFileEditConflict(edits) ?? edits;
};
