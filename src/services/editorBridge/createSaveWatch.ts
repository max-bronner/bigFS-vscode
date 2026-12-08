import { StatusBarAlignment, window } from 'vscode';
import type { Disposable, ExtensionContext } from 'vscode';

export interface SaveWatchOptions {
  key: string;
  statusId: string;
  name: string;
  text: string;
  tooltip: string;
  stopCommand: string;
  stopTitle: string;
  idleMs: number;
  onIdle(): void;
  onStop(): void;
}

export interface SaveWatch extends Disposable {
  noteSave(): void;
}

const stops = new Map<string, () => void>();

export const stopSaveWatch = (key: unknown): void => {
  if (typeof key === 'string') {
    stops.get(key)?.();
  }
};

export const createSaveWatch = (context: ExtensionContext, options: SaveWatchOptions): SaveWatch => {
  const status = window.createStatusBarItem(options.statusId, StatusBarAlignment.Left);
  let idle: ReturnType<typeof setTimeout> | undefined;
  let isStopped = false;
  const stop: Disposable = {
    dispose: () => {
      if (isStopped) {
        return;
      }
      isStopped = true;
      clearTimeout(idle);
      status.dispose();
      stops.delete(options.key);
      const index = context.subscriptions.indexOf(stop);

      if (index >= 0) {
        context.subscriptions.splice(index, 1);
      }
      options.onStop();
    },
  };
  const noteSave = () => {
    clearTimeout(idle);
    idle = setTimeout(() => {
      stop.dispose();
      options.onIdle();
    }, options.idleMs);
  };

  status.name = options.name;
  status.text = options.text;
  status.tooltip = options.tooltip;
  status.command = { command: options.stopCommand, title: options.stopTitle, arguments: [options.key] };
  status.show();
  stops.set(options.key, () => stop.dispose());
  noteSave();
  context.subscriptions.push(stop);
  return { noteSave, dispose: () => stop.dispose() };
};
