import { formatUnifiedDiff } from '../../core/formatUnifiedDiff';
import type { PlannedChanges, PlannedFile } from './agentTool';

export const MAX_RESULT_LENGTH = 24_000;

const MIN_RESULT_LENGTH = 1_000;

const CHARACTERS_PER_TOKEN = 3;

const CUT_LINE_ROOM = 300;

export interface ResultLimits {
  tokenBudget?: number;
  narrowHint: string;
}

export const formatMoreLine = (shown: number, total: number, narrowHint: string): string =>
  total > shown ? `… ${total - shown} more not shown (${total} in all). ${narrowHint}` : '';

export interface Paging {
  offset: number;
  limit: number;
}

export const formatList = (title: string, items: readonly string[], paging: Paging): string[] => {
  if (!items.length) {
    return [`${title}: none.`];
  }

  const shown = items.slice(paging.offset, paging.offset + paging.limit);

  return [
    `${title} (${items.length}):`,
    ...shown.map((item) => `  ${item}`),
    formatMoreLine(paging.offset + shown.length, items.length, 'Page with offset, or raise limit.'),
  ].filter(Boolean);
};

export const formatToolResult = (text: string, { tokenBudget, narrowHint }: ResultLimits): string => {
  const budget =
    tokenBudget && tokenBudget > 0
      ? Math.max(MIN_RESULT_LENGTH, tokenBudget * CHARACTERS_PER_TOKEN)
      : MAX_RESULT_LENGTH;
  const limit = Math.min(MAX_RESULT_LENGTH, budget);

  if (text.length <= limit) {
    return text;
  }

  const kept = text.slice(0, limit - CUT_LINE_ROOM);
  const end = kept.lastIndexOf('\n');
  const shown = end > 0 ? kept.slice(0, end) : kept;
  const left = text.slice(shown.length).split('\n').filter(Boolean).length;

  return `${shown}\n… cut here: ${left} more lines not shown. ${narrowHint}`;
};

export const formatPlace = (
  place: { container: string; gamePath?: string; address: string },
  line?: number,
): string =>
  `${place.gamePath ?? place.address}${line === undefined ? '' : `:${line + 1}`}  [${place.container}]  ${place.address}`;

export const formatChange = ({ path, change }: Pick<PlannedFile, 'path' | 'change'>): string => `${change} ${path}`;

const FILE_DIFF_LINES = 60;
const PLAN_DIFF_LINES = 200;

export const formatPlannedDiff = (file: PlannedFile, maxLines = FILE_DIFF_LINES): string[] =>
  file.after === undefined ? [] : formatUnifiedDiff(file.before ?? '', file.after, { maxLines });

export const formatDryRun = (plan: PlannedChanges, more: readonly string[] = []): string => {
  if (plan.refusal) {
    return `Dry run: nothing would be written. ${plan.refusal}`;
  }

  let left = PLAN_DIFF_LINES;

  return [
    `Dry run of "${plan.title}": nothing was written. Files it would touch (${plan.files.length}):`,
    ...plan.files.flatMap((file) => {
      if (left <= 0 && file.after !== undefined) {
        return [`  ${formatChange(file)}`, '    (diff not shown: the dry run shows no more)'];
      }

      const diff = formatPlannedDiff(file, Math.min(FILE_DIFF_LINES, left));

      left -= diff.length;
      return [`  ${formatChange(file)}`, ...diff.map((line) => `    ${line}`)];
    }),
    ...(plan.notes ?? []),
    ...more,
    'Call again without dryRun to write it; the user confirms first.',
  ].join('\n');
};
