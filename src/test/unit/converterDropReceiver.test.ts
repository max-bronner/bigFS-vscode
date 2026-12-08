import * as assert from 'assert';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs';
import os from 'os';
import path from 'path';
import { createDropReceiver } from '../../node/createDropReceiver';
import type { DropReceiver } from '../../node/createDropReceiver';

const VIDEO = ['mp4', 'png'];

const toChunk = (text: string) => new Uint8Array(Buffer.from(text));

suite('converter drop receiver', () => {
  let root: string;
  let receiver: DropReceiver;

  setup(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'bigfs-test-drop-'));
    receiver = createDropReceiver(root, () => Promise.resolve(1024 ** 4));
  });

  teardown(() => {
    receiver.clear();
    rmSync(root, { recursive: true, force: true });
  });

  test('chunks in order rebuild the file byte for byte in a folder of its own, deleted when discarded', async () => {
    const whole = Buffer.from(Array.from({ length: 700 }, (_, at) => at % 251));

    await receiver.begin(1, 'intro.mp4', whole.length, VIDEO);
    assert.strictEqual(await receiver.write(1, 0, new Uint8Array(whole.subarray(0, 300))), 300);
    assert.strictEqual(await receiver.write(1, 300, new Uint8Array(whole.subarray(300, 650)).buffer), 650);
    assert.strictEqual(await receiver.write(1, 650, new Uint8Array(whole.subarray(650))), 700);

    const file = await receiver.end(1);

    assert.ok(readFileSync(file).equals(whole));
    assert.strictEqual(path.basename(file), 'intro.mp4');
    assert.strictEqual(path.dirname(path.dirname(file)), root);
    assert.ok(path.basename(path.dirname(file)).startsWith('bigfs-drop-'));

    await receiver.discard(path.join(root, 'other.mp4'));
    assert.strictEqual(readdirSync(root).length, 1, 'a path that is no copy is left alone');
    await receiver.discard(file);
    assert.deepStrictEqual(readdirSync(root), []);
  });

  test('a chunk out of order fails the copy and leaves no file', async () => {
    await receiver.begin(1, 'intro.mp4', 8, VIDEO);
    await receiver.write(1, 0, toChunk('abcd'));
    await assert.rejects(receiver.write(1, 2, toChunk('efgh')), /out of order/);
    assert.deepStrictEqual(readdirSync(root), []);
    await assert.rejects(receiver.write(1, 4, toChunk('efgh')), /No copy/);
  });

  test('more bytes than the size declared fail the copy and leave no file', async () => {
    await receiver.begin(1, 'intro.mp4', 6, VIDEO);
    await receiver.write(1, 0, toChunk('abcd'));
    await assert.rejects(receiver.write(1, 4, toChunk('efgh')), /More of the dropped file/);
    assert.deepStrictEqual(readdirSync(root), []);
  });

  test('ending short of the size declared fails the copy and leaves no file', async () => {
    await receiver.begin(1, 'intro.mp4', 8, VIDEO);
    await receiver.write(1, 0, toChunk('abcd'));
    await assert.rejects(receiver.end(1), /Less of the dropped file/);
    assert.deepStrictEqual(readdirSync(root), []);
  });

  test('a name with a path in it, a file the converter does not take and a size out of bounds are refused before anything is written', async () => {
    for (const name of ['../intro.mp4', 'frames/intro.mp4', 'frames\\intro.mp4', 'C:intro.mp4', '..', '', 'nul.mp4', 42]) {
      await assert.rejects(receiver.begin(1, name, 4, VIDEO), /name no file can be written under/, String(name));
    }
    await assert.rejects(receiver.begin(1, 'notes.txt', 4, VIDEO), /not a file this converter takes/);
    for (const size of [-1, 1.5, Number.NaN, '4', 17 * 1024 ** 3]) {
      await assert.rejects(receiver.begin(1, 'intro.mp4', size, VIDEO), /size|larger/, String(size));
    }
    assert.deepStrictEqual(readdirSync(root), []);
  });

  test('a file larger than the space left is refused', async () => {
    const full = createDropReceiver(root, () => Promise.resolve(300 * 1024 * 1024));

    await assert.rejects(full.begin(1, 'intro.mp4', 100 * 1024 * 1024, VIDEO), /does not fit/);
    assert.deepStrictEqual(readdirSync(root), []);
  });

  test('a fifth copy under way at once is refused, and taken once one of the four ends', async () => {
    for (const id of [1, 2, 3, 4]) {
      await receiver.begin(id, `frame${id}.png`, 4, VIDEO);
    }
    await assert.rejects(receiver.begin(5, 'frame5.png', 4, VIDEO), /Too many dropped files/);
    await receiver.cancel(1);
    await receiver.begin(5, 'frame5.png', 4, VIDEO);
  });

  test('copies under way count against the space left', async () => {
    const tight = createDropReceiver(root, () => Promise.resolve(600 * 1024 * 1024));

    await tight.begin(1, 'intro.mp4', 200 * 1024 * 1024, VIDEO);
    await assert.rejects(tight.begin(2, 'outro.mp4', 200 * 1024 * 1024, VIDEO), /does not fit/);
    tight.clear();
  });

  test('a chunk that is not bytes fails the copy and leaves no file', async () => {
    await receiver.begin(1, 'intro.mp4', 4, VIDEO);
    await assert.rejects(receiver.write(1, 0, { 0: 97, 1: 98, 2: 99, 3: 100 }), /did not arrive as bytes/);
    assert.deepStrictEqual(readdirSync(root), []);
  });

  test('a cancelled copy leaves no file, and clearing deletes the finished and the unfinished', async () => {
    await receiver.begin(1, 'intro.mp4', 8, VIDEO);
    await receiver.write(1, 0, toChunk('abcd'));
    await receiver.cancel(1);
    assert.deepStrictEqual(readdirSync(root), []);

    await receiver.begin(2, 'frame1.png', 4, VIDEO);
    await receiver.write(2, 0, toChunk('abcd'));
    await receiver.end(2);
    await receiver.begin(3, 'frame1.png', 4, VIDEO);
    assert.strictEqual(readdirSync(root).length, 2, 'two files of one name each have their folder');
    receiver.clear();
    assert.deepStrictEqual(readdirSync(root), []);
  });
});
