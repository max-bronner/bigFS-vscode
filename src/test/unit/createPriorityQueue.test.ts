import * as assert from 'assert';
import { createPriorityQueue } from '../../core/createPriorityQueue';

const settle = () => new Promise((resolve) => setImmediate(resolve));

const createHeldQueue = (concurrency: number, burst = 3, reserved = 0) => {
  const queue = createPriorityQueue({ concurrency, reserved, burst });
  const started: string[] = [];
  const finishers = new Map<string, () => void>();
  const add = (key: string) =>
    queue.run(key, async () => {
      started.push(key);
      await new Promise<void>((resolve) => finishers.set(key, resolve));
      return key;
    });
  const finishRunning = async () => {
    const running = [...finishers.values()];

    finishers.clear();
    running.forEach((finish) => finish());
    await settle();
  };

  return { queue, started, add, finishRunning, get running() {
    return finishers.size;
  } };
};

suite('createPriorityQueue', () => {
  test('the armed map brush\'s keys start before the 3D view\'s, the first key first, though queued after them (key test)', async () => {
    const held = createHeldQueue(1);

    ['grass', 'rock', 'sand', 'mud'].forEach(held.add);
    await settle();
    held.add('moss');
    held.add('gravel');
    held.queue.prioritise(['gravel', 'moss']);
    await held.finishRunning();
    await held.finishRunning();
    await held.finishRunning();
    assert.deepStrictEqual(held.started, ['grass', 'gravel', 'moss', 'rock']);
  });

  test('a stream of prioritised keys lets the oldest other task start after each burst, so nothing is starved (key test)', async () => {
    const held = createHeldQueue(1, 2);
    const urgent = Array.from({ length: 6 }, (_, at) => `brush${at}`);

    held.queue.prioritise(urgent);
    ['view0', 'view1', 'view2'].forEach(held.add);
    urgent.forEach(held.add);
    await settle();
    for (let at = 0; at < 8; at++) {
      await held.finishRunning();
    }
    assert.deepStrictEqual(held.started, ['view0', 'brush0', 'brush1', 'view1', 'brush2', 'brush3', 'view2', 'brush4', 'brush5']);
  });

  test('a picked type starts at once in a reserved slot while the 3D view\'s reads hold every shared one, which others never take (key test)', async () => {
    const held = createHeldQueue(2, 3, 1);

    ['grass', 'rock', 'sand'].forEach(held.add);
    await settle();
    assert.deepStrictEqual(held.started, ['grass', 'rock'], 'the reserved slot is not for the rest');
    held.add('moss');
    held.queue.prioritise(['moss']);
    await settle();
    assert.deepStrictEqual(held.started, ['grass', 'rock', 'moss']);
    assert.strictEqual(held.running, 3);
  });

  test('runs no more tasks at once than its concurrency, and the rest as slots free', async () => {
    const held = createHeldQueue(2);

    ['a', 'b', 'c', 'd'].forEach(held.add);
    await settle();
    assert.strictEqual(held.running, 2);
    assert.deepStrictEqual(held.started, ['a', 'b']);
    await held.finishRunning();
    assert.deepStrictEqual(held.started, ['a', 'b', 'c', 'd']);
  });

  test('a failed task rejects its caller and the next still runs; prioritise replaces the keys before', async () => {
    const queue = createPriorityQueue({ concurrency: 1, burst: 3 });
    const failed = queue.run('a', () => Promise.reject(new Error('unreadable')));
    const thrown = queue.run('b', () => {
      throw new Error('thrown before its first await');
    });

    await assert.rejects(failed, /unreadable/);
    await assert.rejects(thrown, /thrown before/);
    assert.strictEqual(await queue.run('c', async () => 'read'), 'read');

    const held = createHeldQueue(1);

    held.add('first');
    held.add('x');
    held.add('y');
    held.queue.prioritise(['x']);
    held.queue.prioritise(['y']);
    await settle();
    await held.finishRunning();
    await held.finishRunning();
    assert.deepStrictEqual(held.started, ['first', 'y', 'x']);
  });
});
