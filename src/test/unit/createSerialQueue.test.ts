import * as assert from 'assert';
import { createSerialQueue } from '../../core/createSerialQueue';

suite('createSerialQueue', () => {
  test('starts a task only after the one queued before it has finished', async () => {
    const queue = createSerialQueue();
    const events: string[] = [];
    let finishFirst = () => {};

    const first = queue(async () => {
      events.push('first starts');
      await new Promise<void>((resolve) => {
        finishFirst = resolve;
      });
      events.push('first ends');
      return 1;
    });
    const second = queue(async () => {
      events.push('second starts');
      return 2;
    });

    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepStrictEqual(events, ['first starts']);
    finishFirst();
    assert.deepStrictEqual(await Promise.all([first, second]), [1, 2]);
    assert.deepStrictEqual(events, ['first starts', 'first ends', 'second starts']);
  });

  test('runs the next task after one that failed', async () => {
    const queue = createSerialQueue();
    const failed = queue(async () => {
      throw new Error('refused');
    });

    await assert.rejects(failed, /refused/);
    assert.strictEqual(await queue(async () => 'ran'), 'ran');
  });
});
