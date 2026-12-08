import type { ScriptsMessage } from '../../webview/scripts/protocol';

export interface RevealSession {
  show(message: ScriptsMessage): void;
  ready(): void;
  hide(): void;
}

export const createRevealSession = (post: (message: ScriptsMessage) => void): RevealSession => {
  let last: ScriptsMessage | undefined;
  let isListening = false;

  return {
    show: (message) => {
      last = message;
      if (isListening) {
        post(message);
      }
    },
    ready: () => {
      isListening = true;
      if (last) {
        post(last);
      }
    },
    hide: () => {
      isListening = false;
    },
  };
};
