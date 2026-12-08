import { commands } from 'vscode';
import type { Disposable, LogOutputChannel } from 'vscode';
import { describeError } from '../core/errors';
import { showErrorWithActions } from './errorActions';
import { guardCommand } from './guardCommand';

let log: LogOutputChannel | undefined;

export const setCommandLog = (channel: LogOutputChannel): void => {
  log = channel;
};

export const registerCommand = (
  id: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handler: (...args: any[]) => unknown,
): Disposable =>
  commands.registerCommand(
    id,
    guardCommand(
      id,
      handler,
      () => ({
        showError: (message, error) => void showErrorWithActions(message, error),
        logError: log && ((name, error) => log?.error(name, error)),
      }),
      describeError,
    ),
  );
