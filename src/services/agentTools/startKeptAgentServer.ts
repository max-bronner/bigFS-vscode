import type { Memento, SecretStorage } from 'vscode';
import { createAgentServerToken, startAgentServer } from '../../node/agentServer';
import type { AgentServerOptions, RunningAgentServer } from '../../node/agentServer';

const PORT_KEY = 'bigfs.agentServer.port';

const TOKEN_KEY = 'bigfs.agentServer.token';

export interface AgentServerStores {
  workspaceState: Pick<Memento, 'get' | 'update'>;
  secrets: Pick<SecretStorage, 'get' | 'store'>;
}

export interface AgentServerSession {
  server: RunningAgentServer;
  token: string;
}

const readToken = async (secrets: AgentServerStores['secrets'], warn: (message: string) => void): Promise<string> => {
  try {
    const kept = await secrets.get(TOKEN_KEY);

    if (kept) {
      return kept;
    }

    const token = createAgentServerToken();

    await secrets.store(TOKEN_KEY, token);
    return token;
  } catch (error) {
    warn(`The agent server token could not be kept in secret storage, so it changes with each start: ${String(error)}`);
    return createAgentServerToken();
  }
};

export const startKeptAgentServer = async (
  stores: AgentServerStores,
  answer: AgentServerOptions['answer'],
  warn: (message: string) => void = () => undefined,
): Promise<AgentServerSession> => {
  const token = await readToken(stores.secrets, warn);
  const keptPort = stores.workspaceState.get<number>(PORT_KEY);
  const server = await startAgentServer({ token, answer }, Number.isInteger(keptPort) ? keptPort : 0);

  if (server.port !== keptPort) {
    await stores.workspaceState.update(PORT_KEY, server.port);
  }
  return { server, token };
};

export const rotateAgentServerToken = async (secrets: AgentServerStores['secrets']): Promise<string> => {
  const token = createAgentServerToken();

  await secrets.store(TOKEN_KEY, token);
  return token;
};
