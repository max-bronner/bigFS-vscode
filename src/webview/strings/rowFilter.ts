import type { StringRow } from './protocol';
import { l10n } from '../../core/l10n';

export const ROWS_PER_PAGE = 200;

export const matchesFilter = (row: StringRow, text: string): boolean =>
  !text ||
  row.label.toLowerCase().includes(text) ||
  row.text.toLowerCase().includes(text) ||
  (row.speech ?? '').toLowerCase().includes(text);

export const filterRows = (
  rows: readonly StringRow[],
  filter: string,
): StringRow[] => {
  const text = filter.toLowerCase();

  return rows.filter((row) => matchesFilter(row, text));
};

export const describeCount = (visible: number, total: number): string =>
  visible === total ? l10n.t('{0} labels', total) : l10n.t('{0} of {1} labels', visible, total);
