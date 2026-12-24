import * as assert from 'assert';
import { readZoomPercent, stepZoom } from '../../webview/shared/createZoomControl';

suite('Zoom control', () => {
  test('+ and − step to the next level, held inside the bounds', () => {
    assert.strictEqual(stepZoom(1, 1, 0.1, 32), 1.25);
    assert.strictEqual(stepZoom(1, -1, 0.1, 32), 0.75);
    assert.strictEqual(stepZoom(1.1, 1, 0.1, 32), 1.25);
    assert.strictEqual(stepZoom(1.1, -1, 0.1, 32), 1);
    assert.strictEqual(stepZoom(2.5, 1, 0.1, 2.5), 2.5);
    assert.strictEqual(stepZoom(0.1, -1, 0.1, 2.5), 0.1);
  });

  test('a typed percentage reads with or without its sign and with a decimal comma', () => {
    assert.strictEqual(readZoomPercent('250'), 2.5);
    assert.strictEqual(readZoomPercent(' 50 % '), 0.5);
    assert.strictEqual(readZoomPercent('12,5'), 0.125);
    assert.strictEqual(readZoomPercent('abc'), undefined);
    assert.strictEqual(readZoomPercent('0'), undefined);
    assert.strictEqual(readZoomPercent('-20'), undefined);
  });
});
