import { l10n } from '../../core/l10n';
import type { FromObjectGraphPage } from './protocol';
import type { PageContext } from './pageState';

export interface PostRequestContext extends PageContext {
  notify(text: string): void;
  setAwaitingDrawing(isAwaiting: boolean): void;
}

export const createPostRequest =
  ({ state, vscode, notify, setAwaitingDrawing }: PostRequestContext) =>
  (message: FromObjectGraphPage, words: string): void => {
    if (state.isAwaitingDrawing) {
      notify(l10n.t('Still writing the last change…'));
      return;
    }
    setAwaitingDrawing(true);
    notify(words);
    vscode.postMessage(message);
  };
