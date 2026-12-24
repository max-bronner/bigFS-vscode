import './provideRetailUsage';
import * as assert from 'assert';
import { createPlanGrid } from '../../game/mapgen/plan/planGrid';
import { listCliffShores } from '../../game/mapgen/terrain/listCliffShores';

suite('Map generator cliff shores', () => {
  test('the foot of a cliff is listed at its waterline with the way out to sea, and a beach is not (key test)', () => {
    const grid = createPlanGrid(140, 140, 10);
    const sea = new Uint8Array(140 * 140);
    const heights = new Float32Array(140 * 140);

    for (let row = 0; row < 140; row++) {
      for (let column = 0; column < 140; column++) {
        const at = row * 140 + column;
        const inland = column - 50;

        sea[at] = inland < 0 ? 1 : 0;
        heights[at] = inland < 0 ? 40 : row < 70 ? 140 : Math.min(140, 60 + inland * 2);
      }
    }
    const shores = listCliffShores(sea, heights, 60, grid);

    assert.ok(shores.length >= 10 && shores.length <= 15, `${shores.length} points along 600 units of cliff`);
    shores.forEach(({ point: [x, y], normal, height }) => {
      assert.ok(Math.abs(x - 392) < 8, `the waterline at ${x}`);
      assert.ok(y < 620, `a beach point at ${y}`);
      assert.ok(normal[0] < -0.95, `the way out to sea ${normal.join(', ')}`);
      assert.strictEqual(height, 80);
    });
  });
});
