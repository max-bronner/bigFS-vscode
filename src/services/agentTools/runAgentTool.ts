import type { CancellationToken } from 'vscode';
import { describeError } from '../../core/errors';
import { validateJsonInput } from '../../core/validateJsonInput';
import { AgentToolError } from './agentTool';
import type { AgentTool, AgentToolContext } from './agentTool';
import { formatToolResult } from './formatToolResult';
import { CANCELLED } from './waitForIndex';

export interface AgentToolAnswer {
  text: string;
  isError: boolean;
}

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
    const text = await tool.run((input ?? {}) as Record<string, unknown>, context, token);

    if (token.isCancellationRequested) {
      return { text: CANCELLED, isError: true };
    }
    return { text: formatToolResult(text, { tokenBudget, narrowHint: tool.narrowHint }), isError: false };
  } catch (error) {
    return error instanceof AgentToolError
      ? { text: formatToolResult(error.message, { tokenBudget, narrowHint: tool.narrowHint }), isError: true }
      : { text: `${tool.name} failed: ${describeError(error)}`, isError: true };
  }
};
