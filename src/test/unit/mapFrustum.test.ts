import * as assert from 'assert';
import { createRtsCamera, getViewProjection } from '../../game/terrain/rtsCamera';
import { emptyBox, getFrustumPlanes, growBox, invertMatrix, isBoxVisible, type Box } from '../../webview/map/frustum';

const createView = () => {
  const camera = createRtsCamera();

  camera.farReach = 0;
  return getViewProjection(camera, 1);
};

const box = (x: number, y: number, z: number, size = 1): Box => [x - size, y - size, z - size, x + size, y + size, z + size];

suite('Map 3D frustum', () => {
  test('a box grows from empty to hold every point it is given', () => {
    const grown = emptyBox();

    growBox(grown, 1, 5, -2);
    growBox(grown, -3, 2, 4);
    assert.deepStrictEqual(grown, [-3, 2, -2, 1, 5, 4]);
  });

  test('a box in front of the camera is visible, one behind it, beside it or past the far plane is not', () => {
    const planes = getFrustumPlanes(createView());

    assert.strictEqual(planes.length, 6);
    assert.strictEqual(isBoxVisible(planes, box(0, 0, 0)), true, 'the focus');
    assert.strictEqual(isBoxVisible(planes, box(0, -1000, 0)), false, 'behind the eye');
    assert.strictEqual(isBoxVisible(planes, box(5000, 0, 0)), false, 'far to the east');
    assert.strictEqual(isBoxVisible(planes, box(0, 50000, 0)), false, 'past the far plane');
    assert.strictEqual(isBoxVisible(planes, [-5000, -10, -10, 0, 10, 10]), true);
  });

  test('a matrix times its inverse is the identity, and a singular one inverts to the identity', () => {
    const view = createView();
    const inverse = invertMatrix(view);

    for (let column = 0; column < 4; column++) {
      for (let row = 0; row < 4; row++) {
        let sum = 0;

        for (let k = 0; k < 4; k++) {
          sum += view[k * 4 + row] * inverse[column * 4 + k];
        }
        assert.ok(Math.abs(sum - (row === column ? 1 : 0)) < 1e-3, `[${row}, ${column}] ${sum}`);
      }
    }
    assert.deepStrictEqual(Array.from(invertMatrix(new Float32Array(16))), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  });
});
