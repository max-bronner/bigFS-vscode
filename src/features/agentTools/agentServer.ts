import * as path from 'path';
import { env, l10n, window } from 'vscode';
import type { Disposable, ExtensionContext, LogOutputChannel } from 'vscode';
import { AGENT_SERVER_PATH } from '../../node/agentServer';
import type { AgentTool, AgentToolContext } from '../../services/agentTools/agentTool';
import { answerMcpRequest } from '../../services/agentTools/answerMcpRequest';
import type { AgentKit } from '../../services/agentTools/answerMcpRequest';
import { loadPrompts } from '../../services/agentTools/mcpPrompts';
import { loadSkills } from '../../services/agentTools/mcpSkills';
import { rotateAgentServerToken, startKeptAgentServer } from '../../services/agentTools/startKeptAgentServer';
import type { AgentServerSession } from '../../services/agentTools/startKeptAgentServer';
import { registerCommand } from '../../platform/commands';
import { onDidChangeSetting, settings } from '../../platform/settings';
import { createWriteConfirmation } from './confirmAgentWrite';

const URL_VARIABLE = 'BIGFS_MCP_URL';
const TOKEN_VARIABLE = 'BIGFS_MCP_TOKEN';

const MCP_JSON_ENTRY = JSON.stringify(
  { mcpServers: { bigfs: { type: 'http', url: `\${${URL_VARIABLE}}`, headers: { Authorization: `Bearer \${${TOKEN_VARIABLE}}` } } } },
  undefined,
  2,
);

const formatUrl = (port: number): string => `http://127.0.0.1:${port}${AGENT_SERVER_PATH}`;

const formatClaudeCodeCommand = (port: number, token: string): string =>
  `claude mcp add --transport http --scope local bigfs ${formatUrl(port)} --header "Authorization: Bearer ${token}"`;

export const registerAgentServer = (
  tools: readonly AgentTool[],
  context: AgentToolContext,
  version: string,
  log: LogOutputChannel,
  extension: Pick<ExtensionContext, 'extensionUri' | 'workspaceState' | 'secrets' | 'environmentVariableCollection'>,
): Disposable[] => {
  const kitFolder = path.join(extension.extensionUri.fsPath, 'assets', 'agentKit');
  const warn = (message: string) => log.warn(message);
  const [confirmWrite, confirmation] = createWriteConfirmation(context);
  const variables = extension.environmentVariableCollection;
  let kit: Promise<AgentKit> | undefined;
  let session: Promise<AgentServerSession | undefined> | undefined;

  variables.persistent = false;
  variables.description = l10n.t('Where agents in this terminal reach the bigFS agent server');

  const loadKit = () =>
    (kit ??= Promise.all([loadSkills(path.join(kitFolder, 'skills'), warn), loadPrompts(path.join(kitFolder, 'prompts'), warn)]).then(
      ([skills, prompts]) => ({ skills, prompts }),
    ));

  const start = (): Promise<AgentServerSession | undefined> =>
    startKeptAgentServer(
      extension,
      (message, call) =>
        answerMcpRequest(
          message,
          {
            tools,
            context,
            version,
            allowsWrites: () => settings.agentServerAllowWrites.get(),
            confirmsWrites: () => settings.agentServerConfirmWrites.get() !== 'client',
            confirmWrite,
            loadKit,
          },
          call,
        ),
      warn,
    ).then(
      (running) => {
        log.info(`Agent server listening on 127.0.0.1:${running.server.port}`);
        variables.replace(URL_VARIABLE, formatUrl(running.server.port));
        variables.replace(TOKEN_VARIABLE, running.token);
        return running;
      },
      (error: unknown) => {
        log.error('Failed to start the agent server', error);
        return undefined;
      },
    );

  const stop = async (): Promise<void> => {
    const running = await session;

    session = undefined;
    variables.clear();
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

  const ensureEnabled = async (): Promise<boolean> => {
    if (settings.agentServerEnabled.get()) {
      return true;
    }

    const turnOn = l10n.t('Turn On');
    const answer = await window.showInformationMessage(
      l10n.t('The agent server is off. Turn it on? It listens on this computer only and serves the bigFS tools; the ones that write only if you allow it.'),
      turnOn,
    );

    if (answer !== turnOn) {
      return false;
    }
    await settings.agentServerEnabled.update(true, true);
    follow();
    return true;
  };

  follow();

  return [
    confirmation,
    onDidChangeSetting([settings.agentServerEnabled], follow),
    registerCommand('bigfs.copyAgentServerCommand', async () => {
      if (!(await ensureEnabled())) {
        return;
      }

      const running = await (session ??= start());

      if (!running) {
        void window.showErrorMessage(l10n.t('The agent server could not start; the bigFS output channel says why.'));
        return;
      }

      const line = formatClaudeCodeCommand(running.server.port, running.token);
      const copyEntry = l10n.t('Copy .mcp.json Entry');

      await env.clipboard.writeText(line);

      const answer = await window.showInformationMessage(
        l10n.t('Copied the command that adds bigFS to Claude Code. Run it once in a terminal: the port and token stay the same across restarts until you rotate the token. Terminals of this window also get them as BIGFS_MCP_URL and BIGFS_MCP_TOKEN, which a .mcp.json can name instead.'),
        { modal: false, detail: line },
        copyEntry,
      );

      if (answer === copyEntry) {
        await env.clipboard.writeText(MCP_JSON_ENTRY);
        void window.showInformationMessage(
          l10n.t('Copied a .mcp.json entry that holds no token: it reads BIGFS_MCP_URL and BIGFS_MCP_TOKEN, which only terminals of this window have. Start the agent from such a terminal.'),
        );
      }
    }),
    registerCommand('bigfs.rotateAgentServerToken', async () => {
      await rotateAgentServerToken(extension.secrets);
      if (session) {
        await stop();
        follow();
      }
      void window.showInformationMessage(
        l10n.t('The agent server has a new token. Clients set up with the old one stop working: run bigFS: Copy Agent Server Command for Claude Code again, and open new terminals for BIGFS_MCP_TOKEN.'),
      );
    }),
    { dispose: () => void stop() },
  ];
};
