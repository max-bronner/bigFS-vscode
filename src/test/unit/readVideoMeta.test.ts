import * as assert from 'assert';
import { readVideoMeta } from '../../features/video/readVideoMeta';

suite('browser video metadata', () => {
  test('a video without a picture or a length is refused before any frame is read', () => {
    assert.deepStrictEqual(readVideoMeta({ width: 640, height: 480, duration: 2.5 }), {
      width: 640,
      height: 480,
      duration: 2.5,
    });
    assert.throws(() => readVideoMeta({ width: 0, height: 0, duration: 2.5 }), /no video in it/);
    assert.throws(() => readVideoMeta({ width: 640, height: 480, duration: null }), /how long it is/);
    assert.throws(() => readVideoMeta({ width: 640, height: 480, duration: Infinity }), /how long it is/);
  });
});
