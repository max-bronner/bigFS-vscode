import { l10n } from './l10n';
import type { LineEdit } from './lineEdit';

export type FileEdit =
  | { kind: 'edit'; uri: string; version: number; edit: LineEdit }
  | { kind: 'create'; uri: string; lines: string[] };

export const findFileEditConflict = (edits: readonly FileEdit[]): string | undefined => {
  const created = new Set<string>();
  const ranges = new Map<string, LineEdit[]>();

  for (const each of edits) {
    if (created.has(each.uri)) {
      return l10n.t('{0} is written twice', each.uri);
    }
    if (each.kind === 'create') {
      if (ranges.has(each.uri)) {
        return l10n.t('{0} is written twice', each.uri);
      }
      created.add(each.uri);
      continue;
    }

    const held = ranges.get(each.uri) ?? [];
    const { line, remove } = each.edit;
    const isOverlapping = held.some(
      (other) =>
        line < other.line + Math.max(other.remove, 1) && other.line < line + Math.max(remove, 1),
    );

    if (isOverlapping) {
      return l10n.t('Two edits of {0} overlap', each.uri);
    }
    ranges.set(each.uri, [...held, each.edit]);
  }
  return undefined;
};
