import { env, l10n, window } from 'vscode';
import type { Disposable, LogOutputChannel } from 'vscode';
import { AGENT_SERVER_PATH, MCP_PROTOCOL_VERSIONS, createAgentServerToken, startAgentServer } from '../../node/agentServer';
import type { RunningAgentServer } from '../../node/agentServer';
import type { AgentTool, AgentToolContext } from '../../services/agentTools/agentTool';
import { answerMcpRequest } from '../../services/agentTools/answerMcpRequest';
import { registerCommand } from '../../platform/commands';
import { onDidChangeSetting, settings } from '../../platform/settings';

interface Session {
  server: RunningAgentServer;
  token: string;
}

export const registerAgentServer = (
  tools: readonly AgentTool[],
  context: AgentToolContext,
  version: string,
  log: LogOutputChannel,
): Disposable[] => {
  let session: Promise<Session | undefined> | undefined;

  const start = (): Promise<Session | undefined> => {
    const token = createAgentServerToken();

    return startAgentServer({
      token,
      answer: (message) =>
        answerMcpRequest(message, {
          tools,
          context,
          protocolVersions: MCP_PROTOCOL_VERSIONS,
          version,
          allowsWrites: () => settings.agentServerAllowWrites.get(),
        }),
    }).then(
      (server) => {
        log.info(`Agent server listening on 127.0.0.1:${server.port}`);
        return { server, token };
      },
      (error: unknown) => {
        log.error('Failed to start the agent server', error);
        return undefined;
      },
    );
  };

  const stop = async (): Promise<void> => {
    const running = await session;

    session = undefined;
    if (running) {
      await running.server.close();
      log.info('Agent server stopped');
    }
  };

  const follow = () => {
    if (settings.agentServerEnabled.get()) {
      session ??= start();
    } else if (session) {
      void stop();
    }
  };

  follow();

  return [
    onDidChangeSetting([settings.agentServerEnabled], follow),
    registerCommand('bigfs.copyAgentServerCommand', async () => {
      if (!settings.agentServerEnabled.get()) {
        const turnOn = l10n.t('Turn On');
        const answer = await window.showInformationMessage(
          l10n.t('The agent server is off. Turn it on? It listens on this computer only and serves the bigFS tools; the ones that write only if you allow it.'),
          turnOn,
        );

        if (answer !== turnOn) {
          return;
        }
        await settings.agentServerEnabled.update(true, true);
        follow();
      }

      const running = await (session ??= start());

      if (!running) {
        void window.showErrorMessage(l10n.t('The agent server could not start; the bigFS output channel says why.'));
        return;
      }

      const line = formatClaudeCodeCommand(running.server.port, running.token);

      await env.clipboard.writeText(line);
      void window.showInformationMessage(
        l10n.t('Copied the command that adds bigFS to Claude Code. Run it in a terminal; it holds a token that changes each time VS Code starts the server.'),
        { modal: false, detail: line },
      );
    }),
    { dispose: () => void stop() },
  ];
};

const formatClaudeCodeCommand = (port: number, token: string): string =>
  `claude mcp add --transport http bigfs http://127.0.0.1:${port}${AGENT_SERVER_PATH} --header "Authorization: Bearer ${token}"`;
