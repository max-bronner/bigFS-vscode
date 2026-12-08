import * as assert from 'assert';
import { createDropSender } from '../../webview/converters/createDropSender';
import type { DropSender } from '../../webview/converters/createDropSender';
import { DROP_CHUNK_BYTES } from '../../webview/converters/protocol';
import type { FromConvertersPage } from '../../webview/converters/protocol';

const makeFile = (name: string, size: number): File => {
  const blob = new Blob([new Uint8Array(size).map((_, at) => at % 251)]);

  return { name, size, slice: (start?: number, end?: number) => blob.slice(start, end) } as unknown as File;
};

const connect = (refuse?: FromConvertersPage['kind']) => {
  const sent: FromConvertersPage[] = [];
  let received = 0;
  let sender: DropSender;

  const reply = (message: FromConvertersPage) => {
    if (!('id' in message) || message.kind === 'dropCancel') {
      return;
    }

    const { id } = message;

    if (message.kind === refuse) {
      sender.receive({ kind: 'dropError', id, message: 'refused' });
    } else if (message.kind === 'dropChunk') {
      received += message.bytes.length;
      sender.receive({ kind: 'dropAck', id, received });
    } else if (message.kind === 'dropEnd') {
      sender.receive({ kind: 'dropDone', id, uri: 'file:///tmp/bigfs-drop-1/intro.mp4' });
    } else {
      sender.receive({ kind: 'dropAck', id, received: 0 });
    }
  };

  sender = createDropSender((message) => {
    sent.push(message);
    queueMicrotask(() => reply(message));
  });
  return { sender, sent };
};

suite('converter drop sender', () => {
  test('a file goes in chunks of at most the chunk size, each after the last was taken, with the progress after each', async () => {
    const { sender, sent } = connect();
    const size = 2 * DROP_CHUNK_BYTES + 100;
    const progress: number[] = [];

    const uri = await sender.send('video', makeFile('intro.mp4', size), () => false, (fraction) => progress.push(fraction));

    assert.strictEqual(uri, 'file:///tmp/bigfs-drop-1/intro.mp4');
    assert.deepStrictEqual(
      sent.map((message) => (message.kind === 'dropChunk' ? [message.kind, message.offset, message.bytes.length] : [message.kind])),
      [
        ['dropBegin'],
        ['dropChunk', 0, DROP_CHUNK_BYTES],
        ['dropChunk', DROP_CHUNK_BYTES, DROP_CHUNK_BYTES],
        ['dropChunk', 2 * DROP_CHUNK_BYTES, 100],
        ['dropEnd'],
      ],
    );
    assert.deepStrictEqual(progress, [DROP_CHUNK_BYTES / size, (2 * DROP_CHUNK_BYTES) / size, 1]);
  });

  test('Stop gives the copy up before the next chunk and resolves to nothing', async () => {
    const { sender, sent } = connect();
    let chunks = 0;

    const uri = await sender.send(
      'video',
      makeFile('intro.mp4', 3 * DROP_CHUNK_BYTES),
      () => chunks >= 1,
      () => chunks++,
    );

    assert.strictEqual(uri, undefined);
    assert.deepStrictEqual(
      sent.map(({ kind }) => kind),
      ['dropBegin', 'dropChunk', 'dropCancel'],
    );
  });

  test("the extension's refusal rejects with its reason and gives the copy up", async () => {
    const { sender, sent } = connect('dropChunk');

    await assert.rejects(sender.send('video', makeFile('intro.mp4', 10), () => false, () => undefined), /refused/);
    assert.deepStrictEqual(
      sent.map(({ kind }) => kind),
      ['dropBegin', 'dropChunk', 'dropCancel'],
    );
  });
});
