import { lm } from 'vscode';
import type { ExtensionContext } from 'vscode';
import type { Services } from '../../services/createServices';
import { AGENT_TOOL_CATALOGUE } from '../../services/agentTools/agentToolCatalogue';
import { createAgentToolContext } from '../../services/agentTools/createAgentToolContext';
import { registerAgentServer } from './agentServer';
import { registerLanguageModelTools } from './languageModelTools';

export const registerAgentTools = (context: ExtensionContext, services: Services): void => {
  const toolContext = createAgentToolContext(services, context.extensionUri, context.workspaceState);
  const version = String((context.extension?.packageJSON as { version?: unknown } | undefined)?.version ?? '');

  context.subscriptions.push(
    ...registerLanguageModelTools(lm as Partial<typeof lm> | undefined, AGENT_TOOL_CATALOGUE, toolContext),
    ...registerAgentServer(AGENT_TOOL_CATALOGUE, toolContext, version, services.log, context),
  );
};
