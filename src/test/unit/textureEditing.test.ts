import * as assert from 'assert';
import type { RgbaImage } from '../../formats/texture/textureTools';
import { NEUTRAL_ADJUSTMENTS, adjustImage } from '../../game/textureEditing/adjustImage';
import { blendEdges } from '../../game/textureEditing/blendEdges';
import { composeTerrainBlend } from '../../game/textureEditing/composeTerrainBlend';
import { evenOutLighting } from '../../game/textureEditing/evenOutLighting';
import { makeSeamless } from '../../game/textureEditing/makeSeamless';
import { mapSeamHeat } from '../../game/textureEditing/mapSeamHeat';
import { matchColours } from '../../game/textureEditing/matchColours';
import { measureColours } from '../../game/textureEditing/measureColours';
import { measureWrapSeams } from '../../game/textureEditing/measureWrapSeams';
import { offsetByHalf } from '../../game/textureEditing/offsetByHalf';
import { findWrappedCut, quiltWrapSeams } from '../../game/textureEditing/quiltWrapSeams';
import { resizeImage } from '../../game/textureEditing/resizeImage';
import { runTextureOperation } from '../../game/textureEditing/runTextureOperation';
import type { TextureOperation } from '../../game/textureEditing/runTextureOperation';
import { transformFourier2d } from '../../game/textureEditing/transformFourier';

const createRandom = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);

  value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
  return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
};

const createImage = (width: number, height: number, colour: (x: number, y: number) => [number, number, number, number]): RgbaImage => {
  const pixels = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [red, green, blue, alpha] = colour(x, y);

      pixels.set([red, green, blue, alpha].map((value) => Math.max(0, Math.min(255, Math.round(value)))), (y * width + x) * 4);
    }
  }
  return { width, height, pixels };
};

const createRoughTexture = (side: number, seed: number, ramp = 0): RgbaImage => {
  const random = createRandom(seed);

  return createImage(side, side, (x, y) => {
    const shape = 40 * Math.sin(x * 0.37 + y * 0.11) + 30 * Math.sin(y * 0.23 - x * 0.07) + 20 * (random() - 0.5);
    const light = (ramp * x) / side;

    return [110 + shape + light, 120 + shape * 0.8 + light, 70 + shape * 0.5 + light, 255];
  });
};

const getColumnSpread = ({ width, height, pixels }: RgbaImage): number => {
  const means = Array.from({ length: width }, (_, x) => {
    let sum = 0;

    for (let y = 0; y < height; y++) {
      sum += pixels[(y * width + x) * 4];
    }
    return sum / height;
  });
  const mean = means.reduce((sum, value) => sum + value, 0) / width;

  return Math.sqrt(means.reduce((sum, value) => sum + (value - mean) ** 2, 0) / width);
};

const getMean = ({ pixels }: RgbaImage, channel: number): number => {
  let sum = 0;

  for (let at = channel; at < pixels.length; at += 4) {
    sum += pixels[at];
  }
  return sum / (pixels.length / 4);
};

suite('texture editing', () => {
  test('the half offset wraps by half each side and back again', () => {
    const image = createImage(4, 2, (x, y) => [x * 10, y * 10, 0, 100 + x + y * 4]);
    const offset = offsetByHalf(image);

    assert.deepStrictEqual([...offset.pixels.subarray(0, 4)], [20, 10, 0, 106]);
    assert.deepStrictEqual([...offset.pixels.subarray((1 * 4 + 2) * 4, (1 * 4 + 2) * 4 + 4)], [0, 0, 0, 100]);
    assert.deepStrictEqual(offsetByHalf(offset, true), image);
    const odd = createImage(5, 3, (x, y) => [x, y, x + y, 255]);

    assert.deepStrictEqual(offsetByHalf(offsetByHalf(odd), true), odd);
  });

  test('blending the edges makes left and right, top and bottom meet', () => {
    const image = createRoughTexture(64, 1, 120);
    const before = measureWrapSeams(image);

    assert.ok(before.across > 4 * before.inside, `the test texture has a hard seam: ${JSON.stringify(before)}`);
    for (const mode of ['crossFade', 'mirror'] as const) {
      const after = measureWrapSeams(blendEdges(image, 12, mode));

      assert.ok(after.across <= 1.5 * after.inside, `${mode} across: ${JSON.stringify(after)}`);
      assert.ok(after.down <= 1.5 * after.inside, `${mode} down: ${JSON.stringify(after)}`);
    }
  });

  test('make seamless shrinks a hard seam to the size of the steps inside', () => {
    const image = createRoughTexture(96, 2, 120);
    const before = measureWrapSeams(image);
    const after = measureWrapSeams(makeSeamless(image, 'both', 24));

    assert.ok(before.across > 4 * before.inside, JSON.stringify(before));
    assert.ok(after.across < before.across / 4, `across ${before.across} to ${after.across}`);
    assert.ok(after.across <= 2 * after.inside && after.down <= 2 * after.inside, JSON.stringify(after));
  });

  test('quilting mends shapes cut by the edges without a brightness step', () => {
    const image = createRoughTexture(96, 3);
    const before = measureWrapSeams(image);
    const after = measureWrapSeams(quiltWrapSeams(image, 32));

    assert.ok(before.across > 2 * before.inside, JSON.stringify(before));
    assert.ok(after.across < before.across / 2 && after.down < before.down / 2, `${JSON.stringify(before)} to ${JSON.stringify(after)}`);
  });

  test('the wrapped cut joins itself and follows the cheapest valley', () => {
    const columns = 6;
    const rows = 10;
    const errors = new Float64Array(columns * rows).fill(100);

    for (let y = 0; y < rows; y++) {
      errors[y * columns + (y < 5 ? 2 : 3)] = 0;
    }
    const path = findWrappedCut(errors, columns, rows);

    assert.deepStrictEqual([...path], [2, 2, 2, 2, 2, 3, 3, 3, 3, 3]);
    assert.ok(Math.abs(path[0] - path[rows - 1]) <= 1);
  });

  test('evening out the light flattens a gradient and keeps the mean', () => {
    const random = createRandom(4);
    const waves = createImage(64, 64, (x) => [128 + 60 * Math.cos((2 * Math.PI * x) / 64) + 30 * (random() - 0.5), 100, 90, 255]);
    const ramp = createImage(64, 64, (x) => [70 + 2 * x + 30 * (random() - 0.5), 100, 90, 255]);

    for (const image of [waves, ramp]) {
      const evened = evenOutLighting(image, 4, 1);

      assert.ok(getColumnSpread(evened) < getColumnSpread(image) / 5, `${getColumnSpread(image)} to ${getColumnSpread(evened)}`);
      assert.ok(Math.abs(getMean(evened, 0) - getMean(image, 0)) < 1, `${getMean(image, 0)} to ${getMean(evened, 0)}`);
    }
  });

  test('colour matching moves the mean and spread to the reference', () => {
    const random = createRandom(5);
    const image = createImage(48, 48, () => [90 + 40 * random(), 110 + 40 * random(), 60 + 30 * random(), 255]);
    const reference = measureColours(createImage(48, 48, () => [120 + 60 * random(), 90 + 50 * random(), 80 + 50 * random(), 255]));
    const matched = measureColours(matchColours(image, reference, { brightness: true, contrast: true, colour: true }, 1));

    for (let channel = 0; channel < 3; channel++) {
      assert.ok(Math.abs(matched.mean[channel] - reference.mean[channel]) < 0.005, `mean ${channel}: ${matched.mean[channel]} for ${reference.mean[channel]}`);
      assert.ok(Math.abs(matched.deviation[channel] - reference.deviation[channel]) < 0.005, `spread ${channel}: ${matched.deviation[channel]} for ${reference.deviation[channel]}`);
    }
    const untouched = measureColours(matchColours(image, reference, { brightness: true, contrast: true, colour: true }, 0));

    assert.ok(Math.abs(untouched.mean[0] - measureColours(image).mean[0]) < 0.002);
  });

  test('every operation keeps alpha: colour edits leave it, the rest move it with its pixel', () => {
    const random = createRandom(6);
    const varied = createImage(32, 32, (x, y) => [255 * random(), 255 * random(), 255 * random(), (x * 7 + y * 3) % 256]);
    const constant = createImage(32, 32, () => [255 * random(), 255 * random(), 255 * random(), 77]);
    const reference = measureColours(createRoughTexture(32, 7));
    const tonal: TextureOperation[] = [
      { kind: 'adjust', adjustments: { ...NEUTRAL_ADJUSTMENTS, brightness: 0.2, contrast: 0.3, saturation: 0.5, hue: 40, gamma: 1.4 } },
      { kind: 'evenOutLighting', radius: 4, strength: 1 },
      { kind: 'matchColours', reference, parts: { brightness: true, contrast: true, colour: true }, strength: 1 },
      { kind: 'makeSeamless', method: 'smooth', band: 8 },
    ];
    const moving: TextureOperation[] = [
      { kind: 'offsetByHalf' },
      { kind: 'blendEdges', mode: 'crossFade', band: 6 },
      { kind: 'blendEdges', mode: 'mirror', band: 6 },
      { kind: 'makeSeamless', method: 'both', band: 8 },
      { kind: 'resize', width: 64, height: 16 },
    ];
    const getAlpha = ({ pixels }: RgbaImage) => pixels.filter((_, index) => index % 4 === 3);

    for (const operation of tonal) {
      assert.deepStrictEqual(getAlpha(runTextureOperation(varied, operation)), getAlpha(varied), operation.kind);
    }
    for (const operation of [...tonal, ...moving]) {
      assert.ok(getAlpha(runTextureOperation(constant, operation)).every((alpha) => alpha === 77), operation.kind);
    }
  });

  test('the Fourier transform of any length matches the direct sum and undoes itself', () => {
    const random = createRandom(8);
    const width = 12;
    const height = 5;
    const real = Float64Array.from({ length: width * height }, random);
    const imaginary = Float64Array.from({ length: width * height }, random);
    const expected = { real: new Float64Array(width * height), imaginary: new Float64Array(width * height) };

    for (let v = 0; v < height; v++) {
      for (let u = 0; u < width; u++) {
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const angle = -2 * Math.PI * ((u * x) / width + (v * y) / height);
            const re = real[y * width + x];
            const im = imaginary[y * width + x];

            expected.real[v * width + u] += re * Math.cos(angle) - im * Math.sin(angle);
            expected.imaginary[v * width + u] += re * Math.sin(angle) + im * Math.cos(angle);
          }
        }
      }
    }
    const [workReal, workImaginary] = [new Float64Array(real), new Float64Array(imaginary)];

    transformFourier2d(workReal, workImaginary, width, height, false);
    workReal.forEach((value, index) => assert.ok(Math.abs(value - expected.real[index]) < 1e-9 && Math.abs(workImaginary[index] - expected.imaginary[index]) < 1e-9));
    transformFourier2d(workReal, workImaginary, width, height, true);
    workReal.forEach((value, index) => assert.ok(Math.abs(value - real[index]) < 1e-9 && Math.abs(workImaginary[index] - imaginary[index]) < 1e-9));
  });

  test('resizing a tile keeps it seamless', () => {
    const tile = createImage(48, 48, (x, y) => [128 + 80 * Math.sin((2 * Math.PI * x) / 48), 128 + 80 * Math.cos((2 * Math.PI * y) / 48), 128, 255]);
    const resized = resizeImage(tile, 64, 32);
    const seams = measureWrapSeams(resized);

    assert.deepStrictEqual([resized.width, resized.height], [64, 32]);
    assert.ok(seams.across <= 1.5 * seams.inside && seams.down <= 1.5 * seams.inside, JSON.stringify(seams));
  });

  test('the seam heat lights the wrap of a hard seam and little else', () => {
    const heat = mapSeamHeat(createRoughTexture(64, 9, 160));
    const getHeat = (x: number) => {
      let sum = 0;

      for (let y = 0; y < 64; y++) {
        sum += heat.pixels[(y * 64 + x) * 4 + 3];
      }
      return sum / 64;
    };

    assert.ok(getHeat(0) > 150, `seam column ${getHeat(0)}`);
    assert.ok(getHeat(32) < 40, `inner column ${getHeat(32)}`);
  });

  test('the blend preview ramps from one texture to the other across one cell', () => {
    const under = createImage(64, 64, () => [200, 0, 0, 255]);
    const over = createImage(32, 32, () => [0, 0, 200, 255]);
    const blend = composeTerrainBlend(under, over);
    const red = (x: number, y: number) => blend.pixels[(y * blend.width + x) * 4];

    assert.strictEqual(red(0, 10), 200);
    assert.strictEqual(red(blend.width - 1, 10), 0);
    assert.strictEqual(red(blend.width / 2, 10), 200);
    assert.strictEqual(red(blend.width / 2 + 32, 10), 100);
    assert.strictEqual(red(blend.width / 2 + 64, 10), 0);
  });

  test('neutral adjustments change nothing and brightness raises the mean', () => {
    const image = createRoughTexture(16, 10);

    assert.deepStrictEqual(adjustImage(image, NEUTRAL_ADJUSTMENTS), image);
    assert.ok(getMean(adjustImage(image, { ...NEUTRAL_ADJUSTMENTS, brightness: 0.1 }), 1) > getMean(image, 1) + 20);
  });
});
