import * as assert from 'assert';
import {
  DEFAULT_BRUSH,
  getBrushWeight,
  getDabSpacing,
  getFootprint,
  joinRects,
  listDabs,
  stepBrushSize,
  stepBrushStrength,
} from '../../webview/map/brush/brushCore';
import type { BrushFootprint, BrushSettings } from '../../webview/map/brush/brushCore';
import {
  clampSample,
  flattenSamples,
  getBuildableBand,
  getRampSlope,
  getValueNoise,
  noiseSamples,
  raiseSamples,
  rampSamples,
  smoothSamples,
} from '../../webview/map/brush/terrainSculpt';
import type { SculptGrid } from '../../webview/map/brush/terrainSculpt';

const brush = (settings: Partial<BrushSettings> = {}): BrushSettings => ({ ...DEFAULT_BRUSH, ...settings });

const grid = (width: number, height: number, value = 1000, max = 0xffff): SculptGrid => ({
  width,
  height,
  samples: new Uint16Array(width * height).fill(value),
  max,
});

const block = (x: number, y: number, width: number, height: number, weight = 1): BrushFootprint => ({
  rect: { x, y, width, height },
  weights: new Float32Array(width * height).fill(weight),
});

suite('Map brush', () => {
  test('a brush weighs 1 inside its soft edge and falls to 0 at its rim by its falloff', () => {
    const soft = { size: 10, softEdge: 0.5 };

    assert.strictEqual(getBrushWeight(0, { ...soft, falloff: 'smooth' }), 1);
    assert.strictEqual(getBrushWeight(5, { ...soft, falloff: 'smooth' }), 1);
    assert.strictEqual(getBrushWeight(7.5, { ...soft, falloff: 'linear' }), 0.5);
    assert.strictEqual(getBrushWeight(7.5, { ...soft, falloff: 'smooth' }), 0.5);
    assert.ok(getBrushWeight(6, { ...soft, falloff: 'smooth' }) > getBrushWeight(6, { ...soft, falloff: 'linear' }));
    assert.ok(getBrushWeight(9, { ...soft, falloff: 'smooth' }) < getBrushWeight(9, { ...soft, falloff: 'linear' }));
    assert.strictEqual(getBrushWeight(10, { ...soft, falloff: 'linear' }), 0);
    assert.strictEqual(getBrushWeight(10.01, { ...soft, falloff: 'hard' }), 0);
    assert.strictEqual(getBrushWeight(9.99, { ...soft, falloff: 'hard' }), 1);
    assert.strictEqual(getBrushWeight(9, { size: 10, softEdge: 0, falloff: 'smooth' }), 1);
  });

  test('a footprint is cut to the grid, and a square brush reaches its corners where a circle does not', () => {
    const circle = getFootprint(0, 0, brush({ size: 3, softEdge: 0, falloff: 'hard' }), 10, 10)!;
    const square = getFootprint(5, 5, brush({ size: 2, softEdge: 0, falloff: 'hard', shape: 'square' }), 10, 10)!;

    assert.deepStrictEqual(circle.rect, { x: 0, y: 0, width: 4, height: 4 });
    assert.strictEqual(circle.weights[3 * 4 + 3], 0);
    assert.strictEqual(circle.weights[0], 1);
    assert.deepStrictEqual(square.rect, { x: 3, y: 3, width: 5, height: 5 });
    assert.ok(square.weights.every((weight) => weight === 1));
    assert.strictEqual(getFootprint(-20, -20, brush({ size: 3 }), 10, 10), undefined);
  });

  test('a stroke lays dabs a quarter of the radius apart and carries the rest into the next move', () => {
    const spacing = getDabSpacing(8);
    const first = listDabs([0, 0], [5, 0], spacing, 0);
    const second = listDabs([5, 0], [6, 0], spacing, first.carry);

    assert.strictEqual(spacing, 2);
    assert.deepStrictEqual(first.dabs, [[2, 0], [4, 0]]);
    assert.strictEqual(first.carry, 1);
    assert.deepStrictEqual(second.dabs, [[6, 0]]);
    assert.strictEqual(second.carry, 0);
    assert.strictEqual(getDabSpacing(1), 0.5);
  });

  test('[ ] step the size within 1 to 64 and Shift+[ ] the strength within 1 to 100%', () => {
    assert.strictEqual(stepBrushSize(8, 1), 9);
    assert.strictEqual(stepBrushSize(1, -1), 1);
    assert.strictEqual(stepBrushSize(40, 1), 44);
    assert.strictEqual(stepBrushSize(64, 1), 64);
    assert.strictEqual(stepBrushStrength(0.3, 1), 0.35);
    assert.strictEqual(stepBrushStrength(0.03, -1), 0.01);
    assert.strictEqual(stepBrushStrength(0.98, 1), 1);
  });

  test('raising and lowering clamp to what a sample holds', () => {
    const heights = grid(4, 4, 65000);

    raiseSamples(heights, block(0, 0, 2, 2), 1000);
    assert.strictEqual(heights.samples[0], 65535);
    raiseSamples(heights, block(0, 0, 2, 2), -70000);
    assert.strictEqual(heights.samples[5], 0);
    assert.strictEqual(heights.samples[15], 65000);

    const small = grid(2, 2, 250, 0xff);

    raiseSamples(small, block(0, 0, 2, 2), 10);
    assert.strictEqual(small.samples[3], 255);
    assert.strictEqual(clampSample(-3.4, 255), 0);
    assert.strictEqual(clampSample(12.6, 255), 13);
  });

  test('raising weighs each cell by the brush', () => {
    const heights = grid(3, 1, 0);

    raiseSamples(heights, { rect: { x: 0, y: 0, width: 3, height: 1 }, weights: Float32Array.from([1, 0.5, 0]) }, 100);
    assert.deepStrictEqual([...(heights.samples as Uint16Array)], [100, 50, 0]);
  });

  test('flatten moves toward its height by the rate and, clamped to buildable, keeps the range under the variation', () => {
    const heights = grid(3, 1, 0);

    heights.samples[0] = 100;
    heights.samples[2] = 400;
    flattenSamples(heights, block(0, 0, 3, 1), 200, 0.5);
    assert.deepStrictEqual([...(heights.samples as Uint16Array)], [150, 100, 300]);
    for (let at = 0; at < 30; at++) {
      flattenSamples(heights, block(0, 0, 3, 1), 200, 0.5);
    }
    assert.deepStrictEqual([...(heights.samples as Uint16Array)], [200, 200, 200]);

    const band = getBuildableBand(1000, 256, 0xffff);
    const rough = grid(3, 1, 0);

    rough.samples[0] = 0;
    rough.samples[1] = 1000;
    rough.samples[2] = 5000;
    flattenSamples(rough, block(0, 0, 3, 1), 1000, 0.01, band);
    assert.deepStrictEqual(band, { low: 873, high: 1127 });
    assert.ok(Math.max(...(rough.samples as Uint16Array)) - Math.min(...(rough.samples as Uint16Array)) < 256);
  });

  test('smooth takes a spike down toward its neighbours and leaves flat ground as it is', () => {
    const heights = grid(5, 5, 1000);

    heights.samples[12] = 1900;
    smoothSamples(heights, block(1, 1, 3, 3), 1);
    assert.strictEqual(heights.samples[12], 1100);
    assert.strictEqual(heights.samples[0], 1000);
    assert.strictEqual(heights.samples[6], 1100);
  });

  test('noise is the same for a seed, lies within its amplitude and goes no deeper for a cell painted again', () => {
    assert.strictEqual(getValueNoise(3.3, 7.1, 8, 42), getValueNoise(3.3, 7.1, 8, 42));
    assert.notStrictEqual(getValueNoise(3.3, 7.1, 8, 42), getValueNoise(3.3, 7.1, 8, 43));

    const heights = grid(20, 20, 30000);
    const start = Uint16Array.from(heights.samples as Uint16Array);
    const reached = new Float32Array(400);
    const options = { amplitude: 500, scale: 4, seed: 9, rate: 0.35 };

    for (let at = 0; at < 10; at++) {
      noiseSamples(heights, block(0, 0, 20, 20), start, reached, options);
    }

    const once = Uint16Array.from(heights.samples as Uint16Array);

    noiseSamples(heights, block(0, 0, 20, 20), start, reached, options);
    assert.deepStrictEqual(heights.samples, once);
    assert.ok((heights.samples as Uint16Array).every((value) => Math.abs(value - 30000) <= 500));
    assert.ok((heights.samples as Uint16Array).some((value) => value !== 30000));
  });

  test('a ramp climbs evenly from one end to the other and its slope is its rise over its length', () => {
    const heights = grid(12, 5, 0);
    const rect = rampSamples(heights, { from: [1, 2], to: [11, 2], fromHeight: 100, toHeight: 1100, halfWidth: 1, softEdge: 0 });

    assert.deepStrictEqual(rect, { x: 0, y: 1, width: 12, height: 3 });
    for (let x = 1; x <= 11; x++) {
      assert.strictEqual(heights.samples[2 * 12 + x], 100 + (x - 1) * 100);
    }
    assert.strictEqual(heights.samples[2 * 12], 0);
    assert.strictEqual(getRampSlope({ from: [0, 0], to: [3, 4], fromHeight: 0, toHeight: 50 }), 10);
    assert.strictEqual(rampSamples(heights, { from: [1, 1], to: [1, 1], fromHeight: 0, toHeight: 0, halfWidth: 1, softEdge: 0 }), undefined);
  });

  test('rectangles join to the one around both', () => {
    assert.deepStrictEqual(joinRects(undefined, { x: 1, y: 2, width: 3, height: 4 }), { x: 1, y: 2, width: 3, height: 4 });
    assert.deepStrictEqual(joinRects({ x: 1, y: 2, width: 3, height: 4 }, { x: 0, y: 5, width: 2, height: 4 }), { x: 0, y: 2, width: 4, height: 7 });
  });
});
