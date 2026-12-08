import * as assert from 'assert';
import { createMapKeyHandler, isMapFocused, isOnControl, type MapKeyTarget } from '../../webview/map/mapKeys';
import { attachTerrainControls } from '../../webview/map/terrainControls';
import { createRtsCamera } from '../../game/terrain/rtsCamera';

const createMap = (isHidden: boolean) => {
  const edits: string[] = [];
  const target: MapKeyTarget = {
    isHidden: () => isHidden,
    isTyping: () => false,
    cancelMode: () => edits.push('cancel'),
    deleteSelected: () => edits.push('delete'),
  };

  return { edits, onKey: createMapKeyHandler(target) };
};

const createCanvas = () => {
  const listeners = new Map<string, (event: unknown) => void>();
  const canvas = {
    tabIndex: -1,
    addEventListener: (name: string, listener: (event: unknown) => void) => listeners.set(name, listener),
    removeEventListener: () => undefined,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
  };
  const press = (key: string) => {
    const event = { key, code: '', ctrlKey: false, metaKey: false, repeat: false, isStopped: false, preventDefault: () => undefined, stopPropagation: () => (event.isStopped = true) };

    listeners.get('keydown')?.(event);
    return event.isStopped;
  };

  return { canvas: canvas as unknown as HTMLCanvasElement, press };
};

suite('Map keys', () => {
  test("the 2D map deletes with Delete and leaves [ ] to the Select tool's keys, as the 3D view does", () => {
    const { edits, onKey } = createMap(false);

    ['Delete', '[', ']'].forEach((key) => onKey({ key }));
    assert.deepStrictEqual(edits, ['delete']);
  });

  test("PageUp and PageDown reach the 2D map with the focus on its canvas or the page, not on a panel's button", () => {
    const canvas = { tagName: 'CANVAS' } as Element;

    assert.strictEqual(isMapFocused(canvas, canvas), true);
    assert.strictEqual(isMapFocused({ tagName: 'BODY' } as Element, canvas), true);
    assert.strictEqual(isMapFocused(null, canvas), true);
    assert.strictEqual(isMapFocused({ tagName: 'BUTTON' } as Element, canvas), false);
  });

  test('no key edits the map while the 3D view hides it', () => {
    const { edits, onKey } = createMap(true);

    ['Escape', 'Delete', 'Backspace', '[', ']', 'Enter'].forEach((key) => onKey({ key }));
    assert.deepStrictEqual(edits, []);
  });

  test("the 3D canvas stops the map's edit keys before they reach the page", () => {
    const { canvas, press } = createCanvas();

    attachTerrainControls(canvas, {
      camera: createRtsCamera(),
      getRay: () => ({ origin: [0, 0, 0], direction: [0, 0, -1] }),
      pickGround: () => undefined,
      onChange: () => undefined,
      frameMap: () => undefined,
      onModeKey: () => undefined,
      toggleHelp: () => undefined,
      closeHelp: () => undefined,
    });

    assert.deepStrictEqual(['Delete', 'Backspace'].map(press), [true, true]);
    assert.strictEqual(press('x'), false);
  });

  test("the edit tools' Enter, Delete and Backspace leave a key on a button, a menu item or an outliner row to it", () => {
    const node = (tagName: string, role?: string) => ({ tagName, getAttribute: (name: string) => (name === 'role' ? role ?? null : null) }) as unknown as EventTarget;

    assert.strictEqual(isOnControl(node('BUTTON')), true);
    assert.strictEqual(isOnControl(node('DIV', 'treeitem')), true);
    assert.strictEqual(isOnControl(node('LI', 'menuitemradio')), true);
    assert.strictEqual(isOnControl(node('CANVAS')), false);
    assert.strictEqual(isOnControl(node('BODY')), false);
    assert.strictEqual(isOnControl(null), false);
  });
});
