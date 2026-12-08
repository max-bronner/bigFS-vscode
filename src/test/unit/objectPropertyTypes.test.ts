import * as assert from 'assert';
import { OBJECT_PROPERTY_TYPES } from '../../formats/map/objectPropertyTypes';

suite('Object property types', () => {
  test('the keys the game reads and no shipped map sets come in the type the game reads them as (key test)', () => {
    assert.deepStrictEqual(
      [
        'lightHeightAboveTerrain',
        'lightAmbientColor',
        'lightDiffuseColor',
        'lightInnerRadius',
        'lightOuterRadius',
        'objectVisualRange',
        'objectShroudClearingDistance',
        'objectStoppingDistance',
        'objectGrantUpgrade',
      ].map((key) => OBJECT_PROPERTY_TYPES.get(key)),
      ['real', 'int', 'int', 'real', 'real', 'int', 'int', 'real', 'string'],
    );
  });

  test('the keys shipped maps set keep the type they set them in', () => {
    assert.strictEqual(OBJECT_PROPERTY_TYPES.get('objectInitialHealth'), 'int');
    assert.strictEqual(OBJECT_PROPERTY_TYPES.get('objectPrototypeScale'), 'real');
    assert.strictEqual(OBJECT_PROPERTY_TYPES.get('scorchType'), 'int');
    assert.strictEqual(OBJECT_PROPERTY_TYPES.get('objectRadius'), 'real');
    assert.strictEqual(OBJECT_PROPERTY_TYPES.get('exportWithScript'), 'bool');
    assert.strictEqual(OBJECT_PROPERTY_TYPES.get('notAKey'), undefined);
  });
});
