import * as assert from 'assert';
import type { PlaygroundInstance } from '../../webview/map/playgroundStore';
import type { MapView, ObjectView } from '../../webview/map/protocol';

const loadPage = () => {
  const global = globalThis as { acquireVsCodeApi?: () => unknown };

  global.acquireVsCodeApi ??= () => ({ postMessage: () => undefined, getState: () => undefined, setState: () => undefined });
  /* eslint-disable @typescript-eslint/no-require-imports */
  return {
    ...(require('../../webview/map/addToMap') as typeof import('../../webview/map/addToMap')),
    ...(require('../../webview/map/objectEdits') as typeof import('../../webview/map/objectEdits')),
    ...(require('../../webview/map/messaging') as typeof import('../../webview/map/messaging')),
    ...(require('../../webview/map/state') as typeof import('../../webview/map/state')),
  };
  /* eslint-enable @typescript-eslint/no-require-imports */
};

const { sendToMap, settlePendingAdditions, state, vscode } = loadPage();

const placed = (index: number): ObjectView => ({ index, x: 0, y: 0, z: 0, angle: 0, flags: 0, template: 'GondorFighter', properties: [] });

const ARCHER: PlaygroundInstance = { id: 7, template: 'GondorArcher', position: [10, 20, 0], angle: 0, houseColour: null, conditions: [] };

suite('Add to map', () => {
  const posted: unknown[] = [];
  let removed = 0;
  const host = {
    listSelection: () => [ARCHER],
    getMap: () => state.map,
    isReadOnly: () => false,
    onAdded: () => (removed += 1),
  };

  setup(() => {
    posted.length = 0;
    removed = 0;
    vscode.postMessage = (message) => posted.push(message);
    state.readOnly = false;
    state.map = { objects: [placed(0)], sides: [], teams: [] } as unknown as MapView;
  });

  test('the playground keeps its objects while the edit is on its way and when the host refuses it', () => {
    sendToMap(host, [ARCHER], '', 'team');

    assert.strictEqual(posted.length, 1);
    assert.strictEqual(removed, 0);
    assert.strictEqual(settlePendingAdditions(), undefined);
    assert.strictEqual(removed, 0);
  });

  test('the objects leave the playground once the map comes back with them, and are selected', () => {
    sendToMap(host, [ARCHER], '', 'team');
    state.map = { ...state.map, objects: [placed(0), placed(1)] };

    const arrived = settlePendingAdditions();

    assert.deepStrictEqual(arrived?.indexes, [1]);
    arrived?.onArrived?.();
    assert.strictEqual(removed, 1);
    assert.strictEqual(settlePendingAdditions(), undefined);
  });
});
