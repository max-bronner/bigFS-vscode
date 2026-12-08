import * as assert from 'assert';
import { STROKE_MIRROR_MS, STROKE_SHADOW_MS, createRedrawGate, getStrokeWait } from '../../webview/map/redrawGate';

suite('Map 3D kept drawings', () => {
  test('the shadow map is drawn again only when its key changes, however long the clouds move', () => {
    const shadows = createRedrawGate();
    let draws = 0;

    for (let frame = 0; frame < 600; frame++) {
      if (shadows.isDue('camera A|sun|objects 3', frame / 60)) {
        draws++;
      }
    }
    assert.strictEqual(draws, 1);
    assert.strictEqual(shadows.isDue('camera A|sun|objects 4', 10), true);
    assert.strictEqual(shadows.isDue('camera B|sun|objects 4', 10), true);
    assert.strictEqual(shadows.isDue('camera B|sun|objects 4', 10.1), false);
    shadows.reset();
    assert.strictEqual(shadows.isDue('camera B|sun|objects 4', 10.1), true, 'a reset draws again');
  });

  test('the mirrors follow a change at once and the clock at their interval', () => {
    const mirrors = createRedrawGate(0.1);
    let draws = 0;

    for (let frame = 0; frame < 60; frame++) {
      if (mirrors.isDue('still', frame / 60)) {
        draws++;
      }
    }
    assert.ok(draws >= 9 && draws <= 11, `${draws} redraws`);
    assert.strictEqual(mirrors.isDue('moved', 1.001), true);
    assert.strictEqual(mirrors.isDue('moved', 1.002), false);
  });

  test('a brush stroke redraws the shadow map at most every 100 ms and the mirrors every 250 ms; its end and idle frames at once', () => {
    let shadowAt = -Infinity;
    let mirrorAt = -Infinity;
    let shadows = 0;
    let mirrors = 0;

    for (let frame = 0; frame < 60; frame++) {
      const now = (frame * 1000) / 60;

      if (!getStrokeWait(true, shadowAt, now, STROKE_SHADOW_MS)) {
        shadowAt = now;
        shadows++;
      }
      if (!getStrokeWait(true, mirrorAt, now, STROKE_MIRROR_MS)) {
        mirrorAt = now;
        mirrors++;
      }
    }
    assert.ok(shadows >= 9 && shadows <= 10, `${shadows} shadow maps`);
    assert.ok(mirrors >= 4 && mirrors <= 5, `${mirrors} mirror redraws`);
    assert.strictEqual(getStrokeWait(true, 1000, 1040, STROKE_SHADOW_MS), 60);
    assert.strictEqual(getStrokeWait(false, 1000, 1001, STROKE_MIRROR_MS), 0);
  });
});
