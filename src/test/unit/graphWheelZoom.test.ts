import * as assert from 'assert';
import { getWheelZoomFactor } from '../../webview/objectGraph/plane';

const wheel = (deltaY: number, deltaMode = 0, ctrlKey = false) => getWheelZoomFactor({ deltaY, deltaMode, ctrlKey });

suite('Object graph wheel zoom', () => {
  test('a mouse notch zooms one step of 15 to 20%, however far the scroll setting sends it', () => {
    const notch = wheel(100);

    assert.ok(1 / notch >= 1.15 && 1 / notch <= 1.2, `one notch zoomed by ${notch}`);
    assert.strictEqual(wheel(600), notch);
    assert.ok(Math.abs(wheel(-600) * notch - 1) < 1e-12);
  });

  test('a wheel counting in lines or pages zooms the same step as a notch in pixels', () => {
    assert.strictEqual(wheel(3, 1), wheel(100));
    assert.strictEqual(wheel(1, 2), wheel(100));
  });

  test('touchpad scrolling and pinching zoom by their small deltas', () => {
    assert.ok(wheel(4) > 0.98 && wheel(4) < 1, `a small delta zoomed by ${wheel(4)}`);
    assert.ok(Math.abs(wheel(2) ** 25 - wheel(100)) < 1e-12, 'small deltas add up to a notch');
    assert.strictEqual(wheel(4, 0, true), Math.exp(-4 * 0.01));
  });
});
