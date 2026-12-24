import * as assert from 'assert';
import { countNewBytes, fitTextures, halveTexture } from '../../game/terrain/shrinkTextures';
import type { SceneTexture } from '../../formats/w3d/w3dSceneDraws';

const makeImage = (side: number, fill = 0) => ({ width: side, height: side, pixels: new Uint8Array(side * side * 4).fill(fill) });

suite('map model textures short of room', () => {
  test('a half takes the mean of four texels, is made once, and a small image stays itself', () => {
    const image = makeImage(256);

    [0, 1, 256, 257].forEach((texel, at) => (image.pixels[texel * 4] = at * 40));

    const half = halveTexture(image);

    assert.deepStrictEqual([half.width, half.height, half.pixels.length, half.pixels[0]], [128, 128, 128 * 128 * 4, 60]);
    assert.strictEqual(halveTexture(image), half);
    assert.strictEqual(halveTexture(half), half);
  });

  test('models past the room come coarser instead of being refused, however many are asked for', () => {
    const budget = 64 * 1024 * 1024;
    const held = new Set<SceneTexture>();

    for (let at = 0; at < 60; at++) {
      const fitted = fitTextures([makeImage(1024)], budget - countNewBytes([...held], new Set()), held);

      assert.ok(fitted, `model ${at} was refused`);
      assert.ok(at > 0 || fitted[0].width === 1024, 'the first is drawn whole');
      fitted.forEach((image) => held.add(image));
    }
    assert.ok(countNewBytes([...held], new Set()) <= budget);
  });

  test('an image held already costs nothing and stays whole', () => {
    const image = makeImage(1024);

    assert.deepStrictEqual(fitTextures([image, image], 0, new Set([image])), [image, image]);
    assert.strictEqual(fitTextures([image], 0, new Set()), undefined);
  });
});
