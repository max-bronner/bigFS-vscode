import * as assert from 'assert';
import { isRecord } from '../../core/isRecord';

suite('Records', () => {
  test('a record is an object, never null or an array', () => {
    assert.strictEqual(isRecord({ a: 1 }), true);
    assert.strictEqual(isRecord(JSON.parse('{}')), true);
    assert.strictEqual(isRecord(null), false);
    assert.strictEqual(isRecord([]), false);
    assert.strictEqual(isRecord('{}'), false);
    assert.strictEqual(isRecord(undefined), false);
  });
});
