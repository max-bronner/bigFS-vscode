import { LanguageModelTextPart, LanguageModelToolResult, MarkdownString, l10n } from 'vscode';
import type { CancellationToken, Disposable, LanguageModelTool, lm } from 'vscode';
import { describeError } from '../../core/errors';
import { validateJsonInput } from '../../core/validateJsonInput';
import type { AgentTool, AgentToolContext, PlannedChanges } from '../../services/agentTools/agentTool';
import { runAgentTool } from '../../services/agentTools/runAgentTool';

export const registerLanguageModelTools = (
  api: Partial<Pick<typeof lm, 'registerTool'>> | undefined,
  tools: readonly AgentTool[],
  context: AgentToolContext,
): Disposable[] =>
  typeof api?.registerTool === 'function'
    ? tools.map((tool) => api.registerTool!(tool.name, createLanguageModelTool(tool, context)))
    : [];

const formatConfirmation = (plan: PlannedChanges): MarkdownString => {
  const markdown = new MarkdownString();

  if (plan.refusal) {
    markdown.appendText(l10n.t('Nothing will be written: {0}', plan.refusal));
    return markdown;
  }
  markdown.appendText(`${l10n.t('Files this will touch ({0}):', plan.files.length)}\n\n`);
  for (const { path, change } of plan.files) {
    markdown.appendMarkdown(`- ${change === 'create' ? l10n.t('create') : l10n.t('change')} `);
    markdown.appendMarkdown(`\`${path.replace(/`/g, "'")}\`\n`);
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

const createLanguageModelTool = (tool: AgentTool, context: AgentToolContext): LanguageModelTool<unknown> => ({
  prepareInvocation: async ({ input }, token: CancellationToken) => {
    const invocationMessage = describeCall(tool, input);

    if (tool.isReadOnly || !tool.planChanges || isDryRun(input)) {
      return { invocationMessage };
    }

    const problems = validateJsonInput(tool.inputSchema, input ?? {});
    const plan: PlannedChanges = problems.length
      ? { title: tool.displayName, files: [], refusal: problems.join('; ') }
      : await tool.planChanges(input as Record<string, unknown>, context, token).catch(
          (error: unknown): PlannedChanges => ({ title: tool.displayName, files: [], refusal: describeError(error) }),
        );

    return {
      invocationMessage,
      confirmationMessages: { title: plan.title, message: formatConfirmation(plan) },
    };
  },
  invoke: async ({ input, tokenizationOptions }, token) => {
    const answer = await runAgentTool(tool, input, context, token, tokenizationOptions?.tokenBudget);

    if (answer.isError) {
      throw new Error(answer.text);
    }
    return new LanguageModelToolResult([new LanguageModelTextPart(answer.text)]);
  },
});
