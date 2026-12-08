import * as assert from 'assert';
import { placePopover, placePopoverBeside } from '../../webview/objectGraph/popover';

const BELOW_TOOLBAR = { left: 0, top: 80, width: 1000, height: 520 };

suite('Graph popover placement', () => {
  test('a popover taller than the room below its top keeps its top and scrolls inside the room', () => {
    const placed = placePopover({ width: 360, height: 900 }, { x: 1000, y: 80 }, BELOW_TOOLBAR);

    assert.deepStrictEqual(placed, { left: 632, top: 88, maxHeight: 504 });
    assert.ok(placed.top + placed.maxHeight <= BELOW_TOOLBAR.top + BELOW_TOOLBAR.height);
  });

  test('a popover near the bottom moves up until it fits, never above its room', () => {
    assert.deepStrictEqual(placePopover({ width: 300, height: 200 }, { x: 100, y: 560 }, BELOW_TOOLBAR), { left: 100, top: 392, maxHeight: 200 });
  });

  test('a popover beside a node goes to its right, else its left, never over it while either side has room', () => {
    const node = { left: 300, top: 120, width: 320, height: 400 };

    assert.strictEqual(placePopoverBeside({ width: 300, height: 200 }, node, BELOW_TOOLBAR).left, 632);
    assert.strictEqual(placePopoverBeside({ width: 300, height: 200 }, { ...node, left: 650 }, BELOW_TOOLBAR).left, 338);
  });
});
