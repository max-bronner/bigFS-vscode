import * as assert from 'assert';
import type { EdgeMode, Plane } from '../../core/resampleLanczos';
import { sharpenRcas } from '../../core/sharpenRcas';

const makePlane = (width: number, height: number, paint: (x: number, y: number) => number): Plane => ({
  width,
  height,
  data: Float32Array.from({ length: width * height }, (_, at) => paint(at % width, Math.floor(at / width))),
});

const sharpenGrey = (plane: Plane, sharpness: number, edge: EdgeMode = 'clamp'): Plane => sharpenRcas([plane, plane, plane], sharpness, edge)[0];

const valueAt = (plane: Plane, x: number, y: number) => plane.data[y * plane.width + x];

const makeNoise = (width: number, height: number, seed: number): Plane => {
  let state = seed;

  return makePlane(width, height, () => {
    state = (state * 16807) % 2147483647;
    return (state % 256) / 255;
  });
};

const isClose = (actual: number, expected: number) => Math.abs(actual - expected) < 1e-6;

suite('RCAS sharpening', () => {
  test('a step gains contrast on both sides by the weight its limiter allows, and flat ground stays as it was', () => {
    const step = makePlane(8, 4, (x) => (x < 4 ? 0.2 : 0.8));
    const sharpened = sharpenGrey(step, 0);

    assert.ok(isClose(valueAt(sharpened, 3, 1), 0.15), `dark side ${valueAt(sharpened, 3, 1)}`);
    assert.ok(isClose(valueAt(sharpened, 4, 1), 0.85), `light side ${valueAt(sharpened, 4, 1)}`);
    assert.ok(isClose(valueAt(sharpened, 0, 2), 0.2) && isClose(valueAt(sharpened, 7, 2), 0.8));
  });

  test('the limiter stops a pixel short of clipping: a thin bright line rises to 0.95, not past 1, and a black to white step is left alone', () => {
    const line = makePlane(7, 5, (x) => (x === 3 ? 0.9 : 0.5));

    assert.ok(isClose(valueAt(sharpenGrey(line, 0), 3, 2), 0.95), `line ${valueAt(sharpenGrey(line, 0), 3, 2)}`);

    const blackToWhite = makePlane(6, 3, (x) => (x < 3 ? 0 : 1));

    assert.deepStrictEqual(sharpenGrey(blackToWhite, 0).data, blackToWhite.data);

    const noise = sharpenRcas([makeNoise(16, 16, 3), makeNoise(16, 16, 5), makeNoise(16, 16, 11)], 0, 'clamp');

    assert.ok(noise.every(({ data }) => data.every((value) => value >= 0 && value <= 1)), 'noise stays within 0 to 1');
  });

  test('sharpness 2, the weakest, changes a quarter as much as 0 or less', () => {
    const noise = makeNoise(16, 16, 9);
    const largestChange = (plane: Plane) => Math.max(...plane.data.map((value, at) => Math.abs(value - noise.data[at])));
    const strongest = largestChange(sharpenGrey(noise, 0));
    const weakest = largestChange(sharpenGrey(noise, 2));

    assert.ok(strongest > 0.05, `strongest ${strongest}`);
    assert.ok(weakest > 0 && weakest <= strongest * 0.3, `weakest ${weakest} against ${strongest}`);
  });

  test('wrapped, the left edge reads the right one, so a tiling texture is sharpened as the middle of it laid three by three', () => {
    const noise = makeNoise(9, 7, 13);
    const laid = makePlane(27, 21, (x, y) => valueAt(noise, x % 9, y % 7));
    const wrapped = sharpenGrey(noise, 0, 'wrap');
    const sharpenedLaid = sharpenGrey(laid, 0);
    const middle = makePlane(9, 7, (x, y) => valueAt(sharpenedLaid, x + 9, y + 7));

    assert.deepStrictEqual(wrapped.data, middle.data);
    assert.notDeepStrictEqual(sharpenGrey(noise, 0, 'clamp').data, middle.data);
  });

  test('values a resampler rang past 0 to 1 are read clamped, so the result stays in range', () => {
    const rung = makePlane(6, 3, (x) => (x < 3 ? -0.1 : 1.1));

    assert.deepStrictEqual([...sharpenGrey(rung, 0).data], [0, 0, 0, 1, 1, 1, 0, 0, 0, 1, 1, 1, 0, 0, 0, 1, 1, 1]);
  });
});
