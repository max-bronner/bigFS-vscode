import * as assert from 'assert';
import {
  applyAxisKey,
  buildAxisGuide,
  constrainDelta,
  describeAxis,
  getAxisOfKey,
  getEffectiveAxis,
  raiseObjects,
  toggleAxis,
} from '../../webview/map/moveAxis';
import type { ObjectView } from '../../webview/map/protocol';
import { buildFieldBatch, summarizeObjects } from '../../webview/map/selectionEdits';

const object = (index: number, x: number, y: number, z = 0): ObjectView => ({ index, x, y, z, angle: 0, flags: 0, template: 'GondorFighter', properties: [] });

const key = (name: string, modifiers: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean }> = {}) => ({
  key: name,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  ...modifiers,
});

suite('Map move axis', () => {
  test('X, Y and Z ask for an axis, in either case and without Ctrl, Cmd or Alt; the same key again frees it', () => {
    assert.strictEqual(getAxisOfKey(key('x')), 'x');
    assert.strictEqual(getAxisOfKey(key('Y')), 'y');
    assert.strictEqual(getAxisOfKey(key('z')), 'height');
    assert.strictEqual(getAxisOfKey(key('z', { ctrlKey: true })), undefined);
    assert.strictEqual(getAxisOfKey(key('x', { altKey: true })), undefined);
    assert.strictEqual(getAxisOfKey(key('q')), undefined);
    assert.strictEqual(toggleAxis('free', 'x'), 'x');
    assert.strictEqual(toggleAxis('x', 'y'), 'y');
    assert.strictEqual(toggleAxis('height', 'height'), 'free');
  });

  test('holding an axis key keeps the axis it gave, rather than flickering it on and off', () => {
    assert.strictEqual(applyAxisKey('free', key('x')), 'x');
    assert.strictEqual(applyAxisKey('x', { ...key('x'), repeat: true }), 'x');
    assert.strictEqual(applyAxisKey('free', { ...key('z'), repeat: true }), 'free');
    assert.strictEqual(applyAxisKey('x', key('x')), 'free');
    assert.strictEqual(applyAxisKey('x', key('q')), undefined);
  });

  test('an axis keeps one coordinate of a move, none for the height; Shift keeps a free move to the longer one', () => {
    assert.deepStrictEqual(constrainDelta([30, -12], 'x'), [30, 0]);
    assert.deepStrictEqual(constrainDelta([30, -12], 'y'), [0, -12]);
    assert.deepStrictEqual(constrainDelta([30, -12], 'height'), [0, 0]);
    assert.deepStrictEqual(constrainDelta([30, -12], 'free'), [30, -12]);
    assert.strictEqual(getEffectiveAxis('free', true, [5, -40]), 'y');
    assert.strictEqual(getEffectiveAxis('free', true, [41, -40]), 'x');
    assert.strictEqual(getEffectiveAxis('free', false, [5, -40]), 'free');
    assert.strictEqual(getEffectiveAxis('x', true, [5, -40]), 'x');
    assert.deepStrictEqual(['free', 'x', 'y', 'height'].map((axis) => describeAxis(axis as 'free')), ['', 'along X', 'along Y', 'height only']);
  });

  test('a height move changes only the z offset, rounded as a move rounds', () => {
    const objects = [object(0, 10, 20, 5), object(1, 30, 40)];

    assert.deepStrictEqual(raiseObjects(objects, [0, 1, 7], 12.34567), [
      { index: 0, x: 10, y: 20, z: 17.35, angle: 0 },
      { index: 1, x: 30, y: 40, z: 12.35, angle: 0 },
    ]);
  });

  test('the guide runs along the ground through the anchor, or up from the ground for the height', () => {
    const ground = (x: number) => x / 10;
    const along = buildAxisGuide([100, 50, 0], 'x', ground)!;

    assert.deepStrictEqual(along[0], [-300, 50, -30]);
    assert.deepStrictEqual(along[along.length - 1], [500, 50, 50]);
    assert.ok(along.every(([, y]) => y === 50));
    assert.deepStrictEqual(buildAxisGuide([100, 50, 30], 'height', ground), [
      [100, 50, 10],
      [100, 50, 70],
    ]);
    assert.strictEqual(buildAxisGuide([100, 50, 0], 'free', ground), undefined);
  });

  test('a typed X or Y sets it on every selected object as one step, and several show Mixed until they line up', () => {
    const objects = [object(0, 10, 20), object(1, 30, 20)];
    const summary = summarizeObjects(objects);

    assert.deepStrictEqual(summary.x, { kind: 'mixed' });
    assert.deepStrictEqual(summary.y, { kind: 'same', value: 20 });
    assert.deepStrictEqual(buildFieldBatch(objects, [0, 1], 'x', 55), {
      edits: [
        { kind: 'object', index: 0, x: 55 },
        { kind: 'object', index: 1, x: 55 },
      ],
      label: 'Set X of 2 objects',
    });
  });
});
