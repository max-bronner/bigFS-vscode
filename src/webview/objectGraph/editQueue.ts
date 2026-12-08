import type { GraphNode } from '../../game/objects/objectGraph';
import type { ObjectGraphAction } from '../../game/objects/objectGraphEdits';
import { isGraphActionStillDrawn } from '../../game/objects/isActionStillDrawn';
import { l10n } from '../../core/l10n';
import { element } from '../shared/element';
import { createButton } from '../shared/createButton';
import type { PageContext } from './pageState';

const AWAIT_LIMIT = 15000;

export interface EditQueueContext extends PageContext {
  showNodeInDetail(id: string): GraphNode | undefined;
}

export const createEditQueue = ({ state, elements: { root, status }, vscode, showNodeInDetail }: EditQueueContext) => {
  let awaitTimer: ReturnType<typeof setTimeout> | undefined;

  const notify = (text: string) => {
    state.isShowingStartHint = false;
    status.replaceChildren(text);
  };

  const setAwaitingDrawing = (isAwaiting: boolean) => {
    state.isAwaitingDrawing = isAwaiting;
    root.classList.toggle('awaiting', isAwaiting);
    clearTimeout(awaitTimer);
    if (isAwaiting) {
      awaitTimer = setTimeout(() => {
        setAwaitingDrawing(false);
        notify(
          state.queuedEdit
            ? l10n.t('The editor did not answer; the last change may not have been written, and the one after it was not')
            : l10n.t('The editor did not answer; the last change may not have been written'),
        );
        state.queuedEdit = undefined;
      }, AWAIT_LIMIT);
    }
  };

  const post = (action: ObjectGraphAction, asked = state.revision) => {
    if (state.isAwaitingDrawing) {
      const replaced = state.queuedEdit;

      state.queuedEdit = state.sentGraph && { action, graph: state.sentGraph };
      notify(
        replaced
          ? l10n.t('Writing the last change; this one follows once it is drawn, replacing the one that was waiting')
          : l10n.t('Writing the last change; this one follows once it is drawn'),
      );
      return;
    }
    setAwaitingDrawing(true);
    vscode.postMessage({ kind: 'edit', revision: asked, action });
  };

  const postQueuedEdit = () => {
    const queued = state.queuedEdit;

    state.queuedEdit = undefined;
    if (!queued) {
      return;
    }
    if (state.sentGraph && isGraphActionStillDrawn(queued.action, queued.graph, state.sentGraph)) {
      post(queued.action);
    } else {
      notify(l10n.t('The change made while the last one was written was not written: the lines it acted on moved. Make it again.'));
    }
  };

  const postMacro = (name: string, value: string, shownValue: string) => {
    if (state.isAwaitingDrawing) {
      notify(l10n.t('Still writing the last change…'));
      return;
    }
    setAwaitingDrawing(true);
    vscode.postMessage({ kind: 'macro', revision: state.revision, name, value, shownValue });
  };

  const postRecipe = (recipe: 'ability' | 'upgrade', words: string) => {
    if (state.isAwaitingDrawing) {
      notify(l10n.t('Still writing the last change…'));
      return;
    }
    setAwaitingDrawing(true);
    notify(words);
    vscode.postMessage({ kind: 'recipe', revision: state.revision, recipe });
  };

  const confirmEdit = (text: string, where?: string, made?: string) => {
    const undo = createButton(l10n.t('Undo'), l10n.t('Undo the change in the text'), () => vscode.postMessage({ kind: 'undo' }));
    const written = element('span', ` · ${text}`);
    const show = made && createButton(l10n.t('Show in Detail'), l10n.t('Show what was added in Detail'), () => showNodeInDetail(made));

    undo.className = 'link';
    if (where) {
      written.title = l10n.t('Written in {0}', where);
    }
    state.isShowingStartHint = false;
    status.replaceChildren(undo, written);
    if (show) {
      show.className = 'link status-action';
      status.append(' ', show);
    }
  };

  const flashEditedRow = ({ uri, line }: { uri: string; line: number }) => {
    for (const { node } of state.views.values()) {
      const rows =
        node.place?.uri === uri ? [...root.querySelectorAll<HTMLElement>(`[data-node="${CSS.escape(node.id)}"] .row[data-line="${line}"]`)] : [];

      for (const row of rows) {
        row.classList.add('flash');
        setTimeout(() => row.classList.remove('flash'), 1600);
      }
      if (rows.length) {
        return;
      }
    }
  };

  return { notify, setAwaitingDrawing, post, postQueuedEdit, postRecipe, postMacro, confirmEdit, flashEditedRow };
};
