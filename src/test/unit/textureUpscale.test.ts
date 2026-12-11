import * as assert from 'assert';
import { resampleLanczos } from '../../core/resampleLanczos';
import { scaleXbrz } from '../../core/scaleXbrz';
import type { RgbaImage } from '../../formats/texture/textureTools';
import { createScaler } from '../../game/textureUpscale/createScaler';
import { upscaleTexture } from '../../game/textureUpscale/upscaleTexture';
import type { ColourPlanes, ColourScaler } from '../../game/textureUpscale/upscaleTexture';
import { requireWithVscode } from './requireWithVscode';

/* eslint-disable @typescript-eslint/no-require-imports */
const { readUpscaleOptions, reviewUpscale } = requireWithVscode(
  {},
  () => require('../../features/upscale/upscaleTextures') as typeof import('../../features/upscale/upscaleTextures'),
);
/* eslint-enable @typescript-eslint/no-require-imports */

const makeImage = (width: number, height: number, paint: (x: number, y: number) => [number, number, number, number]): RgbaImage => {
  const pixels = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      pixels.set(paint(x, y), (y * width + x) * 4);
    }
  }
  return { width, height, pixels };
};

const tileThreeByThree = (image: RgbaImage): RgbaImage =>
  makeImage(image.width * 3, image.height * 3, (x, y) => {
    const at = ((y % image.height) * image.width + (x % image.width)) * 4;

    return [image.pixels[at], image.pixels[at + 1], image.pixels[at + 2], image.pixels[at + 3]];
  });

const cutMiddle = (image: RgbaImage, width: number, height: number): RgbaImage =>
  makeImage(width, height, (x, y) => {
    const at = ((y + height) * image.width + x + width) * 4;

    return [image.pixels[at], image.pixels[at + 1], image.pixels[at + 2], image.pixels[at + 3]];
  });

const makeNoise = (width: number, height: number, seed = 7): RgbaImage => {
  let state = seed;
  const next = () => {
    state = (state * 16807) % 2147483647;
    return state % 256;
  };

  return makeImage(width, height, () => [next(), next(), next(), 255]);
};

const pixelAt = (image: RgbaImage, x: number, y: number) => [...image.pixels.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4)];

const rgb = (red: number, green: number, blue: number) => (red << 16) | (green << 8) | blue;

const blurAndDouble = (tile: ColourPlanes): ColourPlanes => {
  const { width, height } = tile;
  const data = new Float32Array(3 * width * 2 * height * 2);

  for (let channel = 0; channel < 3; channel++) {
    const from = channel * width * height;
    const to = channel * width * height * 4;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let sum = 0;

        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            sum += tile.data[from + Math.min(height - 1, Math.max(0, y + dy)) * width + Math.min(width - 1, Math.max(0, x + dx))];
          }
        }
        for (let cell = 0; cell < 4; cell++) {
          data[to + (y * 2 + (cell >> 1)) * width * 2 + x * 2 + (cell & 1)] = sum / 9;
        }
      }
    }
  }
  return { width: width * 2, height: height * 2, data };
};

suite('texture upscale', () => {
  test('Lanczos gives the size asked, keeps a flat colour flat and spreads a dot evenly about its place', () => {
    const flat = resampleLanczos({ width: 5, height: 3, data: new Float32Array(15).fill(0.4) }, 20, 12, 'clamp');

    assert.deepStrictEqual([flat.width, flat.height, flat.data.length], [20, 12, 240]);
    assert.ok(flat.data.every((value) => Math.abs(value - 0.4) < 1e-6));

    const dot = new Float32Array(25);

    dot[12] = 1;
    const spread = resampleLanczos({ width: 5, height: 5, data: dot }, 10, 10, 'clamp');
    const at = (x: number, y: number) => spread.data[y * 10 + x];

    assert.ok(at(4, 4) > 0.5 && at(4, 4) === Math.max(...spread.data));
    assert.ok(Math.abs(at(4, 4) - at(5, 5)) < 1e-6 && Math.abs(at(3, 4) - at(6, 5)) < 1e-6);
    assert.ok(at(0, 0) < 0.01);
  });

  test('xBRZ scales flat art by each factor, keeps a checker as blocks and rounds a staircase', () => {
    const white = rgb(255, 255, 255);
    const black = 0;
    const checker = Uint32Array.from({ length: 16 }, (_, at) => ((at % 4) + (at >> 2)) % 2 ? white : black);

    for (const scale of [2, 3, 4] as const) {
      const scaled = scaleXbrz(checker, 4, 4, scale);

      assert.strictEqual(scaled.length, 16 * scale * scale);
      assert.ok(scaled.every((colour, at) => colour === checker[Math.floor(Math.floor(at / (4 * scale)) / scale) * 4 + Math.floor((at % (4 * scale)) / scale)]));
    }

    const staircase = Uint32Array.from({ length: 64 }, (_, at) => ((at % 8) < (at >> 3) ? black : white));
    const scaled = scaleXbrz(staircase, 8, 8, 4);
    const mixed = scaled.filter((colour) => colour !== white && colour !== black);

    assert.ok(mixed.length > 0, 'the diagonal is blended');
    assert.strictEqual(scaled[0], white);
    assert.strictEqual(scaled[scaled.length - 32], black);
  });

  test('a tiling texture continues across its edges: its upscale is the middle of the upscale of it laid three by three', () => {
    const texture = makeNoise(8, 6);

    for (const method of ['lanczos', 'xbrz'] as const) {
      const tiled = upscaleTexture(texture, { scale: 2, isTiling: true, isPowerOfTwo: false }, createScaler(method, 2));
      const laid = upscaleTexture(tileThreeByThree(texture), { scale: 2, isTiling: false, isPowerOfTwo: false }, createScaler(method, 2));

      assert.deepStrictEqual(tiled.pixels, cutMiddle(laid, 16, 12).pixels, method);
    }

    const alone = upscaleTexture(texture, { scale: 2, isTiling: false, isPowerOfTwo: false }, createScaler('lanczos', 2));
    const laid = upscaleTexture(tileThreeByThree(texture), { scale: 2, isTiling: false, isPowerOfTwo: false }, createScaler('lanczos', 2));

    assert.notDeepStrictEqual(alone.pixels, cutMiddle(laid, 16, 12).pixels);
  });

  test('alpha is upscaled apart with Lanczos, whatever the colour scaler does, and an opaque texture stays opaque', () => {
    const cutOut = makeImage(8, 8, (x, y) => [x * 30, y * 30, 90, x < 4 ? 0 : 255]);
    const grey: ColourScaler = {
      padding: 0,
      scale: ({ width, height }) => ({ width: width * 4, height: height * 4, data: new Float32Array(3 * width * height * 16).fill(0.5) }),
    };
    const scaled = upscaleTexture(cutOut, { scale: 4, isTiling: false, isPowerOfTwo: false }, grey);

    assert.deepStrictEqual([scaled.width, scaled.height], [32, 32]);
    assert.deepStrictEqual(pixelAt(scaled, 3, 10), [128, 128, 128, 0]);
    assert.deepStrictEqual(pixelAt(scaled, 30, 10), [128, 128, 128, 255]);
    assert.ok(pixelAt(scaled, 15, 10)[3] < 128 && pixelAt(scaled, 16, 10)[3] > 128);

    const opaque = upscaleTexture(makeNoise(4, 4), { scale: 2, isTiling: false, isPowerOfTwo: false }, createScaler('xbrz', 2));

    assert.ok(opaque.pixels.every((value, at) => at % 4 !== 3 || value === 255));
  });

  test('a side that comes out other than a power of two goes to the nearest one, and a 2× scaler runs twice for 4×', () => {
    const odd = makeNoise(5, 3);
    const rounded = upscaleTexture(odd, { scale: 4, isTiling: false, isPowerOfTwo: true }, createScaler('lanczos', 4));

    assert.deepStrictEqual([rounded.width, rounded.height], [16, 16]);

    let runs = 0;
    const doubling: ColourScaler = {
      padding: 1,
      scale: (colour) => {
        runs++;
        return blurAndDouble(colour);
      },
    };
    const twice = upscaleTexture(makeNoise(4, 4), { scale: 4, isTiling: false, isPowerOfTwo: false }, doubling);

    assert.deepStrictEqual([twice.width, twice.height, runs], [16, 16, 2]);
  });

  test('Sharpen runs after the upscale: the colour gains contrast, its alpha stays as unsharpened, and a tiling texture still continues across its edges', () => {
    const translucent = makeImage(8, 8, (x, y) => [((x * 5 + y * 3) % 7) * 30 + 40, x * 25 + 20, 90 + y * 10, x < 4 ? 50 : 210]);
    const plain = upscaleTexture(translucent, { scale: 2, isTiling: false, isPowerOfTwo: false }, createScaler('lanczos', 2));
    const sharpened = upscaleTexture(translucent, { scale: 2, isTiling: false, isPowerOfTwo: false, sharpness: 0 }, createScaler('lanczos', 2));
    const channel = (image: RgbaImage, offset: number) => image.pixels.filter((_, at) => at % 4 === offset);
    const spread = (values: Uint8Array) => {
      const mean = values.reduce((sum, value) => sum + value, 0) / values.length;

      return values.reduce((sum, value) => sum + (value - mean) ** 2, 0);
    };

    assert.ok(spread(channel(sharpened, 0)) > spread(channel(plain, 0)), 'the red channel spreads further from its mean');
    assert.deepStrictEqual(channel(sharpened, 3), channel(plain, 3));

    const texture = makeNoise(8, 6);
    const tiled = upscaleTexture(texture, { scale: 2, isTiling: true, isPowerOfTwo: false, sharpness: 0 }, createScaler('lanczos', 2));
    const laid = upscaleTexture(tileThreeByThree(texture), { scale: 2, isTiling: false, isPowerOfTwo: false, sharpness: 0 }, createScaler('lanczos', 2));

    assert.deepStrictEqual(tiled.pixels, cutMiddle(laid, 16, 12).pixels);
  });

  test('the dialog\'s Sharpen steps are RCAS stops from 2, the weakest, to 0, and Off or anything else leaves it unsharpened', () => {
    const sharpnessOf = (sharpen: string) => readUpscaleOptions({ scale: '2', sharpen, tiling: false, powerOfTwo: true }).sharpness;

    assert.deepStrictEqual(['off', 'light', 'medium', 'strong', 'toString'].map(sharpnessOf), [undefined, 2, 1, 0, undefined]);

    const notesOf = (sharpen: string) => reviewUpscale({ method: 'lanczos', scale: '2', sharpen, output: 'folder' }, { names: ['a.tga'], canEdit: false }).notes;

    assert.ok(notesOf('light').some((note) => note.includes('RCAS')));
    assert.ok(!notesOf('off').some((note) => note.includes('RCAS')));
  });
});
