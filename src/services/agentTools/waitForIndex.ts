import type { CancellationToken } from 'vscode';
import { AgentToolError } from './agentTool';
import type { AgentToolContext } from './agentTool';

export const INDEX_WAIT_MS = 60_000;

export const INDEX_BUILDING =
  'The INI index is still building (a full install takes a while the first time). Try the same call again in a minute.';

export const CANCELLED = 'Cancelled.';

export const waitForIndex = async (
  context: Pick<AgentToolContext, 'isIndexReady' | 'whenIndexReady'>,
  token: CancellationToken,
  waitMs = INDEX_WAIT_MS,
): Promise<void> => {
  if (token.isCancellationRequested) {
    throw new AgentToolError(CANCELLED);
  }
  if (context.isIndexReady()) {
    return;
  }

  let timer: NodeJS.Timeout | undefined;
  let subscription: { dispose(): void } | undefined;

  try {
    const stopped = await Promise.race([
      context.whenIndexReady().then(() => undefined),
      new Promise<string>((resolve) => {
        timer = setTimeout(() => resolve(INDEX_BUILDING), waitMs);
      }),
      new Promise<string>((resolve) => {
        subscription = token.onCancellationRequested(() => resolve(CANCELLED));
      }),
    ]);

    if (stopped) {
      throw new AgentToolError(stopped);
    }
  } finally {
    clearTimeout(timer);
    subscription?.dispose();
  }
};
