import type { PlannedChanges } from './agentTool';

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

export const formatChange = ({ path, change }: PlannedChanges['files'][number]): string => `${change} ${path}`;

export const formatDryRun = (plan: PlannedChanges, more: readonly string[] = []): string =>
  plan.refusal
    ? `Dry run: nothing would be written. ${plan.refusal}`
    : [
        `Dry run of "${plan.title}": nothing was written. Files it would touch (${plan.files.length}):`,
        ...plan.files.map((file) => `  ${formatChange(file)}`),
        ...(plan.notes ?? []),
        ...more,
        'Call again without dryRun to write it; the user confirms first.',
      ].join('\n');
