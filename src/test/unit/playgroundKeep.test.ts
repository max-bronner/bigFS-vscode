import * as assert from 'assert';
import type { PlaygroundInstance } from '../../webview/map/playgroundStore';

const loadKeep = () => {
  const global = globalThis as { acquireVsCodeApi?: () => unknown };

  global.acquireVsCodeApi ??= () => ({ postMessage: () => undefined, getState: () => undefined, setState: () => undefined });
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('../../webview/map/playgroundKeep') as typeof import('../../webview/map/playgroundKeep');
};

const { readKeptPlayground, toKeptPlayground } = loadKeep();

const ARCHERS: PlaygroundInstance = {
  id: 3,
  template: 'TestArcherHorde',
  position: [10, 20, 5],
  angle: 1.5,
  houseColour: [1, 0, 0],
  conditions: ['WEAPONSET_PLAYER_UPGRADE'],
  order: { kind: 'move', x: 0, y: 0 },
  shots: 4,
};

suite('Playground kept for a page built again', () => {
  test('keeps the 3D view, the camera and each object where it stands, through JSON as VS Code holds it', () => {
    const kept = toKeptPlayground(true, { focus: [1, 2, 3], yaw: 0.5, pitch: 0.7, distance: 300 }, [
      ARCHERS,
      { id: 4, template: 'Target dummy', isDummy: true, position: [0, 0, 0], angle: 0, houseColour: null, conditions: [] },
    ]);
    const read = readKeptPlayground(JSON.parse(JSON.stringify(kept)));

    assert.deepStrictEqual(read, {
      is3d: true,
      view: { focus: [1, 2, 3], yaw: 0.5, pitch: 0.7, distance: 300 },
      instances: [
        { id: 3, template: 'TestArcherHorde', position: [10, 20, 5], angle: 1.5, houseColour: [1, 0, 0], conditions: ['WEAPONSET_PLAYER_UPGRADE'] },
        { id: 4, template: 'Target dummy', isDummy: true, position: [0, 0, 0], angle: 0, houseColour: null, conditions: [] },
      ],
    });
  });

  test('skips what is not as it was written, a second object of one id, and a state that kept nothing', () => {
    const read = readKeptPlayground({
      is3d: 'yes',
      view: { focus: [1, 2], yaw: 0, pitch: 0, distance: 1 },
      instances: [
        { id: 1, template: 'TestA', position: [0, 0, 0], angle: 0, houseColour: null, conditions: [7, 'MOVING'] },
        { id: 1, template: 'TestB', position: [0, 0, 0], angle: 0, houseColour: null },
        { id: 2, template: 'TestC', position: [0, 0, 'x'], angle: 0, houseColour: null },
        { id: 3, template: 'TestD', position: [0, 0, 0], angle: 0 },
        null,
      ],
    });

    assert.deepStrictEqual(read, {
      is3d: false,
      instances: [{ id: 1, template: 'TestA', position: [0, 0, 0], angle: 0, houseColour: null, conditions: ['MOVING'] }],
    });
    assert.strictEqual(readKeptPlayground(undefined), undefined);
    assert.strictEqual(readKeptPlayground({ instances: new Array(500).fill(ARCHERS).map((each, id) => ({ ...each, id })) })?.instances.length, 64);
  });
});
