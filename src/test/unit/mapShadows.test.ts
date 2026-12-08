import * as assert from 'assert';
import {
  SHADOW_BIAS,
  fitShadowCascades,
  fitShadowToView,
  getCascadeReaches,
  getCasterCulling,
  getFrustumCorners,
  getGroundStart,
  getLightViewProjection,
  getVisibleRegion,
  type ShadowCamera,
} from '../../game/terrain/shadowCascades';
import type { Vec3 } from '../../game/terrain/terrainLighting';

const project = (m: Float32Array, [x, y, z]: Vec3): Vec3 => {
  const w = m[3] * x + m[7] * y + m[11] * z + m[15];

  return [0, 1, 2].map((row) => (m[row] * x + m[4 + row] * y + m[8 + row] * z + m[12 + row]) / w) as Vec3;
};

const close = (actual: number[], expected: number[], tolerance = 1e-4) =>
  expected.forEach((value, at) => assert.ok(Math.abs(actual[at] - value) < tolerance, `[${at}] ${actual[at]} != ${value}`));

const CAMERA: ShadowCamera = { eye: [0, -100, 100], target: [0, 0, 0], up: [0, 0, 1], fovY: Math.PI / 4, near: 1, far: 5000 };

suite('Map shadows in 3D', () => {
  test('the cascades split three quarters of the way from even to logarithmic; the last reaches as far as the whole', () => {
    const [first, second, last] = getCascadeReaches(10, 1000, 3);

    close([first, second], [340 + (10 * 100 ** (1 / 3) - 340) * 0.75, 670 + (10 * 100 ** (2 / 3) - 670) * 0.75]);
    assert.strictEqual(last, Infinity);
  });

  test("the light's volume looks down its travel from depth back, near at the eye and far depth plus half out, in GL's depth", () => {
    const matrix = getLightViewProjection([0, 0, -1], [100, 200, 0], 50, 300);

    close(project(matrix, [100, 200, 0]), [0, 0, -1 + 600 / 350]);
    close(project(matrix, [150, 250, 300]), [1, 1, -1]);
    close(project(matrix, [50, 150, -50]), [-1, -1, 1]);
  });

  test('a fitted volume is widened by half a texel and snapped so the world origin falls on a texel', () => {
    const texels = 2048;
    const fitted = fitShadowToView([0.4, 0.5, -0.75], CAMERA, 16 / 9, { distance: 400, depth: 1000, texels });

    assert.ok(Math.abs(fitted.texel - (2 * fitted.radius) / texels) < 1e-9);
    close([fitted.range], [fitted.radius * 2 + 1000], 1e-6);

    const [x, y] = project(fitted.viewProjection, [0, 0, 0]).map((value) => ((value + 1) / 2) * texels);

    assert.ok(Math.abs(x - Math.round(x)) < 1e-2 && Math.abs(y - Math.round(y)) < 1e-2, `${x}, ${y}`);
  });

  test('the ground starts where the frame bottom meets the focus height; the view clipped to a box inside it is the box', () => {
    close([getGroundStart(CAMERA, 16 / 9)], [100]);
    assert.strictEqual(getGroundStart({ ...CAMERA, eye: [0, -100, 0], fovY: 0.1 }, 16 / 9), 0);

    const corners = getFrustumCorners(CAMERA, 16 / 9, 1, 500);
    const region = getVisibleRegion(corners, [
      [-5, -5, -5],
      [5, 5, 5],
    ])!;

    assert.strictEqual(region.length, 8);
    assert.strictEqual(getVisibleRegion(corners, [[1000, 1000, 1000], [1001, 1001, 1001]]), undefined);
  });

  test('each cascade biases by the widest one\'s world bias scaled down by its texel, in its own depth', () => {
    const cascades = fitShadowCascades([0.4, 0.5, -0.75], CAMERA, 16 / 9, [
      [-500, -500, 0],
      [500, 500, 100],
    ]);
    const last = cascades[2];

    assert.strictEqual(cascades.length, 3);
    assert.ok(cascades[0].texel < cascades[1].texel && cascades[1].texel <= last.texel);
    close([last.bias], [SHADOW_BIAS / (last.texel * 2048 + 1000)], 1e-9);
    assert.deepStrictEqual(fitShadowCascades([0, 0, 0], CAMERA, 1, undefined), []);
  });

  test("a one-sided caster casts only from faces turned to the sun, so a sky dome's inside casts nothing", () => {
    assert.strictEqual(getCasterCulling({ twoSided: false }), 'back');
    assert.strictEqual(getCasterCulling({ twoSided: true }), 'none');

    const isFrontFacing = (light: Float32Array, triangle: Vec3[]) => {
      const [a, b, c] = triangle.map((point) => project(light, point));

      return (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]) > 0;
    };
    const light = getLightViewProjection([0.3, 0.4, -0.87], [0, 0, 0], 5000, 6000);
    const roof: Vec3[] = [[0, 0, 10], [10, 0, 10], [0, 10, 10]];
    const domeTop: Vec3[] = [[0, 0, 5000], [0, 10, 5000], [10, 0, 5000]];

    assert.ok(isFrontFacing(light, roof));
    assert.ok(!isFrontFacing(light, domeTop));
  });
});
