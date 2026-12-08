import * as assert from 'assert';
import { routeKey } from '../../webview/objectGraph/planeKeys';
import type { GraphLevel, RoutedKey } from '../../webview/objectGraph/planeKeys';

const press = (key: string, held: Partial<RoutedKey> = {}): RoutedKey => ({ key, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...held });

const KEYS = [
  press('Delete'),
  press('ArrowLeft'),
  press('a', { ctrlKey: true }),
  press('f'),
  press('A', { shiftKey: true }),
  press('z', { ctrlKey: true }),
  press('Escape'),
  press('ArrowLeft', { altKey: true }),
  press('f', { ctrlKey: true }),
  press('F3', { shiftKey: true }),
];

const route = (level: GraphLevel) => KEYS.map((key) => routeKey(level, key));

suite('Graph page keys', () => {
  test("on the Overview, Shift+A, Back and the search act, Escape still closes what is open and the hidden plane's keys do nothing", () => {
    assert.deepStrictEqual(route('overview'), ['none', 'none', 'none', 'none', 'add', 'history', 'escape', 'back', 'search', 'search']);
  });

  test('Shift+E expands and Shift+C collapses every node in Detail only, and neither with Ctrl or Alt held', () => {
    assert.deepStrictEqual(
      [
        routeKey('detail', press('E', { shiftKey: true })),
        routeKey('detail', press('C', { shiftKey: true })),
        routeKey('overview', press('E', { shiftKey: true })),
        routeKey('detail', press('c', { shiftKey: true, ctrlKey: true })),
        routeKey('detail', press('e', { shiftKey: true, altKey: true })),
        routeKey('detail', press('e')),
      ],
      ['extendAll', 'compactAll', 'none', 'plane', 'plane', 'plane'],
    );
  });

  test("in Detail, the plane's keys act, and Alt+Left goes back rather than moving the selection", () => {
    assert.deepStrictEqual(route('detail'), ['plane', 'plane', 'plane', 'plane', 'add', 'history', 'escape', 'back', 'search', 'search']);
  });

  test('in the inspector or a menu, Delete, the arrows, Ctrl+C, V and D, F2 and Shift+E act on no node, while undo, Shift+A, Back and the search still act', () => {
    assert.deepStrictEqual(
      [...KEYS, press('v', { ctrlKey: true }), press('d', { ctrlKey: true }), press('F2'), press('E', { shiftKey: true })].map((key) => routeKey('detail', key, true)),
      ['none', 'none', 'none', 'none', 'add', 'history', 'none', 'back', 'search', 'search', 'none', 'none', 'none', 'none'],
    );
  });
});
