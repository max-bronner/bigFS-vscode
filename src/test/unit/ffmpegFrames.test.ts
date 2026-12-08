import * as assert from 'assert';
import childProcess from 'child_process';
import { EventEmitter } from 'events';
import { PassThrough } from 'stream';
import { createFfmpegFrameSource } from '../../node/ffmpeg';

const spawnFake = (frames: Buffer, stderr: string, code: number) => {
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: () => true,
  });

  child.stderr.end(Buffer.from(stderr));
  child.stdout.end(frames);
  child.stdout.once('end', () => setImmediate(() => child.emit('close', code)));
  return child;
};

const readFrames = async (frames: Buffer, stderr: string, code: number): Promise<number[][]> => {
  const original = childProcess.spawn;

  childProcess.spawn = (() => spawnFake(frames, stderr, code)) as unknown as typeof childProcess.spawn;
  try {
    const source = createFfmpegFrameSource('ffmpeg', 'movie.mp4', 1, 1, 30);
    const read: number[][] = [];

    for (let frame = await source.next(); frame; frame = await source.next()) {
      read.push([...frame]);
    }
    return read;
  } finally {
    childProcess.spawn = original;
  }
};

suite('FFmpeg frame source', () => {
  test('the exit status, not stderr, says whether the stream ended whole', async () => {
    const twoFrames = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);

    assert.deepStrictEqual(await readFrames(twoFrames, 'deprecated pixel format used\n', 0), [
      [1, 2, 3, 4],
      [5, 6, 7, 8],
    ]);
    await assert.rejects(readFrames(twoFrames.subarray(0, 6), 'Invalid data found\n', 1), /FFmpeg: Invalid data found/);
  });
});
