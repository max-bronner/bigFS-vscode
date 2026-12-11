import type { CancellationToken } from 'vscode';
import { describeError } from '../../core/errors';
import { formatCount } from '../../core/messages';
import { validateJsonInput } from '../../core/validateJsonInput';
import { AgentToolError } from './agentTool';
import type { AgentTool, AgentToolContext, AgentToolResult, ToolImage } from './agentTool';
import { checkIniText } from './checkIniText';
import type { IniFinding } from './checkIniText';
import { formatToolResult } from './formatToolResult';
import { CANCELLED } from './waitForIndex';

export interface AgentToolAnswer {
  text: string;
  isError: boolean;
  images?: readonly ToolImage[];
}

const WRITE_FINDING_CAP = 30;

const WRITE_CHECK_FILE_MAX = 50;

const INI_FILE = /\.(ini|inc)$/i;

const CHARACTERS_PER_TOKEN = 3;

const toFindingKey = ({ kind, severity, message }: IniFinding): string => `${kind}|${severity}|${message}`;

const subtractFindings = (after: readonly IniFinding[], before: readonly IniFinding[]): IniFinding[] => {
  const left = new Map<string, number>();

  before.forEach((finding) => left.set(toFindingKey(finding), (left.get(toFindingKey(finding)) ?? 0) + 1));
  return after.filter((finding) => {
    const count = left.get(toFindingKey(finding)) ?? 0;

    left.set(toFindingKey(finding), count - 1);
    return count <= 0;
  });
};

const labelFinding = ({ kind, severity }: IniFinding): string =>
  kind === 'unresolved' ? 'unresolved' : kind === 'string' ? 'missing string' : severity;

const formatWriteAppendix = async (context: AgentToolContext, result: AgentToolResult, token: CancellationToken): Promise<string> => {
  const lines = result.changeId === undefined ? [] : [`Change ${result.changeId}: bigfs_revertChange id=${result.changeId} takes it back.`];
  const checked = (result.files ?? []).filter(({ uri, change }) => change !== 'delete' && INI_FILE.test(uri.path));

  if (!checked.length) {
    return lines.join('\n');
  }

  const schema = await context.getSchema();
  const recorded = result.changeId === undefined ? undefined : context.journal.get(result.changeId);
  const hasReferences = context.isIndexReady();
  const found: (IniFinding & { name: string })[] = [];
  let held = 0;

  for (const { uri, change, from } of checked.slice(0, WRITE_CHECK_FILE_MAX)) {
    if (token.isCancellationRequested) {
      break;
    }

    const options = { hasReferences, hasStrings: true };
    const after = checkIniText(context, uri, await context.readText(uri).catch(() => ''), schema, options);
    const before = recorded?.files.find((file) => file.uri.toString() === uri.toString())?.before;
    const baseline =
      change === 'change' && before && 'text' in before
        ? before.text
        : from
          ? await context.readText(from).catch(() => undefined)
          : undefined;
    const added = baseline === undefined ? after : subtractFindings(after, checkIniText(context, uri, baseline, schema, options));
    const place = context.describeFile(uri);

    held += after.length - added.length;
    found.push(...added.map((finding) => ({ ...finding, name: place.gamePath ?? place.address })));
  }

  const scope = `${formatCount(Math.min(checked.length, WRITE_CHECK_FILE_MAX), 'INI file')} checked${checked.length > WRITE_CHECK_FILE_MAX ? ` of ${checked.length}` : ''}${hasReferences ? '' : ', references not checked: the index is still building'}`;
  const errors = found.filter(({ severity, kind }) => severity === 'error' || kind === 'unresolved').length;

  lines.push(
    found.length
      ? `Check of the files written (${scope}): ${formatCount(found.length, 'new problem')}${errors ? `, ${errors} to fix now` : ''}:`
      : `Check of the files written (${scope}): no new problems.`,
    ...found.slice(0, WRITE_FINDING_CAP).map((finding) => `  ${finding.name}:${finding.line + 1}:${finding.start + 1}  ${labelFinding(finding)}  ${finding.message}`),
  );
  if (found.length > WRITE_FINDING_CAP) {
    lines.push(`  … ${found.length - WRITE_FINDING_CAP} more: bigfs_checkIni lists every problem of a file.`);
  }
  if (held) {
    lines.push(`  ${formatCount(held, 'problem')} the files held before ${held === 1 ? 'is' : 'are'} not listed.`);
  }
  return lines.join('\n');
};

export const runAgentTool = async (
  tool: AgentTool,
  input: unknown,
  context: AgentToolContext,
  token: CancellationToken,
  tokenBudget?: number,
): Promise<AgentToolAnswer> => {
  const problems = validateJsonInput(tool.inputSchema, input ?? {});

  if (problems.length) {
    return {
      text: `Invalid input for ${tool.name}:\n${problems.map((problem) => `- ${problem}`).join('\n')}`,
      isError: true,
    };
  }

  try {
    const result = await tool.run((input ?? {}) as Record<string, unknown>, context, token);

    if (typeof result === 'string') {
      return token.isCancellationRequested
        ? { text: CANCELLED, isError: true }
        : { text: formatToolResult(result, { tokenBudget, narrowHint: tool.narrowHint }), isError: false };
    }

    const appendix = await formatWriteAppendix(context, result, token).catch((error: unknown) => `The files written could not be checked: ${describeError(error)}`);
    const budget = tokenBudget && tokenBudget > 0 ? Math.max(1, tokenBudget - Math.ceil(appendix.length / CHARACTERS_PER_TOKEN)) : undefined;

    return {
      text: [formatToolResult(result.text, { tokenBudget: budget, narrowHint: tool.narrowHint }), appendix].filter(Boolean).join('\n'),
      isError: false,
      ...(result.images?.length ? { images: result.images } : {}),
    };
  } catch (error) {
    return error instanceof AgentToolError
      ? { text: formatToolResult(error.message, { tokenBudget, narrowHint: tool.narrowHint }), isError: true }
      : { text: `${tool.name} failed: ${describeError(error)}`, isError: true };
  }
};
