import * as assert from 'assert';
import { RATE_SCALE_LIMITS, getClipRateScale } from '../../game/objects/clipRate';

const ONE_SECOND = { naturalSeconds: 1, frameSeconds: 1, weaponCycle: 0 };

suite('Clip rate', () => {
  test('a clip whose Distance is half what the unit covers in its length plays twice as fast', () => {
    assert.strictEqual(getClipRateScale({ distance: 30 }, { ...ONE_SECOND, speed: 60 }), 2);
  });

  test('the fit is clamped, and a unit standing still plays its clip at its own rate', () => {
    assert.strictEqual(getClipRateScale({ distance: 1 }, { ...ONE_SECOND, speed: 100 }), RATE_SCALE_LIMITS[1]);
    assert.strictEqual(getClipRateScale({ distance: 1000 }, { ...ONE_SECOND, speed: 1 }), RATE_SCALE_LIMITS[0]);
    assert.strictEqual(getClipRateScale({ distance: 30 }, { ...ONE_SECOND, speed: 0 }), 1);
    assert.strictEqual(getClipRateScale(undefined, { ...ONE_SECOND, speed: 60 }), 1);
  });

  test('a speed factor plays at the middle of its band, and weapon timing fits one pass to the cycle', () => {
    assert.strictEqual(getClipRateScale({ speedRange: [0.4, 0.6] }, { ...ONE_SECOND, speed: 0 }), 0.5);
    assert.strictEqual(getClipRateScale({ speedRange: [2, 1] }, { ...ONE_SECOND, speed: 0 }), 1);
    assert.strictEqual(getClipRateScale({ usesWeaponTiming: true }, { ...ONE_SECOND, speed: 0, weaponCycle: 2 }), 0.5);
  });
});
