import { LanguageModelDataPart, LanguageModelTextPart, LanguageModelToolResult, MarkdownString, l10n } from 'vscode';
import type { CancellationToken, Disposable, LanguageModelTool, lm } from 'vscode';
import { describeError } from '../../core/errors';
import { validateJsonInput } from '../../core/validateJsonInput';
import type { AgentTool, AgentToolContext, PlannedChanges } from '../../services/agentTools/agentTool';
import { formatPlannedDiff } from '../../services/agentTools/formatToolResult';
import { runAgentTool } from '../../services/agentTools/runAgentTool';

export const registerLanguageModelTools = (
  api: Partial<Pick<typeof lm, 'registerTool'>> | undefined,
  tools: readonly AgentTool[],
  context: AgentToolContext,
): Disposable[] =>
  typeof api?.registerTool === 'function'
    ? tools.map((tool) => api.registerTool!(tool.name, createLanguageModelTool(tool, context)))
    : [];

const FILE_DIFF_LINES = 40;
const PLAN_DIFF_LINES = 120;

const formatConfirmation = (plan: PlannedChanges): MarkdownString => {
  const markdown = new MarkdownString();

  if (plan.refusal) {
    markdown.appendText(l10n.t('Nothing will be written: {0}', plan.refusal));
    return markdown;
  }
  markdown.appendText(`${l10n.t('Files this will touch ({0}):', plan.files.length)}\n\n`);
  let left = PLAN_DIFF_LINES;

  for (const file of plan.files) {
    const { path, change } = file;
    const diff = left > 0 ? formatPlannedDiff(file, Math.min(FILE_DIFF_LINES, left)) : [];

    markdown.appendMarkdown(`- ${change === 'create' ? l10n.t('create') : change === 'delete' ? l10n.t('delete') : l10n.t('change')} `);
    markdown.appendMarkdown(`\`${path.replace(/`/g, "'")}\`\n`);
    if (diff.length) {
      const fence = '`'.repeat(Math.max(3, ...diff.map((line) => (line.match(/`+/g) ?? []).reduce((most, run) => Math.max(most, run.length + 1), 0))));

      markdown.appendMarkdown(`\n${fence}diff\n${diff.join('\n')}\n${fence}\n\n`);
      left -= diff.length;
    }
  }
  for (const note of plan.notes ?? []) {
    markdown.appendText(`\n${note}`);
  }
  return markdown;
};

const describeCall = (tool: AgentTool, input: unknown): string => {
  try {
    return tool.describeInvocation((input ?? {}) as Record<string, unknown>);
  } catch {
    return tool.displayName;
  }
};

const isDryRun = (input: unknown): boolean => (input as { dryRun?: unknown } | undefined)?.dryRun === true;

const createLanguageModelTool = (tool: AgentTool, context: AgentToolContext): LanguageModelTool<unknown> => {
  const refusals = new Map<string, string>();

  return {
    prepareInvocation: async ({ input }, token: CancellationToken) => {
      const invocationMessage = context.isIndexReady() ? describeCall(tool, input) : l10n.t('{0} (the INI index is still loading)', describeCall(tool, input));

      if (tool.isReadOnly || !tool.planChanges || isDryRun(input) || tool.isReadingCall?.((input ?? {}) as Record<string, unknown>)) {
        return { invocationMessage };
      }

      const problems = validateJsonInput(tool.inputSchema, input ?? {});
      const plan: PlannedChanges = problems.length
        ? { title: tool.displayName, files: [], refusal: problems.join('; ') }
        : await tool.planChanges(input as Record<string, unknown>, context, token).catch(
            (error: unknown): PlannedChanges => ({ title: tool.displayName, files: [], refusal: describeError(error) }),
          );
      const key = JSON.stringify(input ?? {});

      if (plan.refusal) {
        refusals.set(key, plan.refusal);
      } else {
        refusals.delete(key);
      }

      return {
        invocationMessage,
        confirmationMessages: { title: plan.title, message: formatConfirmation(plan) },
      };
    },
    invoke: async ({ input, tokenizationOptions }, token) => {
      const key = JSON.stringify(input ?? {});
      const refusal = refusals.get(key);

      if (refusal !== undefined) {
        refusals.delete(key);
        throw new Error(`Nothing written: ${refusal}`);
      }

      const answer = await runAgentTool(tool, input, context, token, tokenizationOptions?.tokenBudget);

      if (answer.isError) {
        throw new Error(answer.text);
      }
      return new LanguageModelToolResult([
        new LanguageModelTextPart(answer.text),
        ...(answer.images ?? []).map((image) => LanguageModelDataPart.image(image.data, image.mimeType)),
      ]);
    },
  };
};
