import * as assert from 'assert';
import type { ObjectGraph } from '../../game/objects/objectGraph';
import type { ObjectGraphAction } from '../../game/objects/objectGraphEdits';
import { createEditQueue } from '../../webview/objectGraph/editQueue';
import type { EditQueueContext } from '../../webview/objectGraph/editQueue';

const createQueue = () => {
  const status = { text: '', replaceChildren: (text: string) => (status.text = text) };
  const posted: unknown[] = [];
  const state = { revision: 1, isAwaitingDrawing: false, isShowingStartHint: false, queuedEdit: undefined, sentGraph: { nodes: [], wires: [] } as unknown as ObjectGraph };
  const queue = createEditQueue({
    state,
    elements: { root: { classList: { toggle: () => undefined } }, status },
    vscode: { postMessage: (message: unknown) => posted.push(message) },
    showNodeInDetail: () => undefined,
  } as unknown as EditQueueContext);

  return { queue, status, posted, state: state as { queuedEdit?: { action: ObjectGraphAction } } };
};

const setField = (value: string): ObjectGraphAction => ({ kind: 'object', action: { kind: 'setField', line: 1, value } });

suite('Graph edit queue', () => {
  test('an edit made while the last is written waits, and one made after it replaces it and says so', () => {
    const { queue, status, posted, state } = createQueue();

    try {
      queue.post(setField('5'));
      queue.post(setField('6'));

      const waiting = status.text;

      queue.post(setField('7'));
      assert.deepStrictEqual(
        [posted.length, waiting, status.text, state.queuedEdit?.action],
        [
          1,
          'Writing the last change; this one follows once it is drawn',
          'Writing the last change; this one follows once it is drawn, replacing the one that was waiting',
          setField('7'),
        ],
      );
    } finally {
      queue.setAwaitingDrawing(false);
    }
  });
});
