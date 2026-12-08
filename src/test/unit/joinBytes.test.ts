import * as assert from 'assert';
import { joinBytes } from '../../core/joinBytes';

suite('Joining bytes', () => {
  test('joins views of larger buffers by their own bytes, into a copy', () => {
    const source = Buffer.from([9, 1, 2, 3, 9]);
    const view = source.subarray(1, 4);
    const joined = joinBytes([view, Uint8Array.of(), Uint8Array.of(4, 5)]);

    assert.deepStrictEqual([...joined], [1, 2, 3, 4, 5]);
    source[1] = 7;
    assert.strictEqual(joined[0], 1);
    assert.strictEqual(joinBytes([]).length, 0);
  });
});
