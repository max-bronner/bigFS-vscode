import * as assert from 'assert';
import { weatherCliffs } from '../../game/mapgen/terrain/weatherCliffs';

suite('Map generator cliff weathering', () => {
  const [WIDTH, HEIGHT, CELL] = [80, 200, 10];
  const cliff = () => Float32Array.from({ length: WIDTH * HEIGHT }, (_, at) => Math.min(100, Math.max(0, ((at % WIDTH) - 39) * 34)));
  const steepest = (heights: Float32Array) =>
    Array.from({ length: HEIGHT }, (_, row) => Math.max(...Array.from({ length: WIDTH - 1 }, (__, column) => (heights[row * WIDTH + column + 1] - heights[row * WIDTH + column]) / CELL)));

  test('key: a face stays steep but for the places it is worn at, gentler there, and its worn face stays a barrier', () => {
    const heights = cliff();
    const worn = weatherCliffs(heights, { width: WIDTH, height: HEIGHT, cellSize: CELL, isKept: () => false, isUnbent: () => true, seed: 5 });
    const rows = steepest(heights);
    const whole = cliff();
    const changed = rows.map((_, row) => heights.slice(row * WIDTH, (row + 1) * WIDTH).some((value, column) => Math.abs(value - whole[row * WIDTH + column]) > 8));
    const share = changed.filter(Boolean).length / HEIGHT;

    assert.ok(share > 0.1 && share < 0.8, `${share} of the face worn`);
    assert.ok(rows.some((slope) => slope < 1.5), `no row gentler than ${Math.min(...rows)}`);
    assert.ok(rows.filter((slope) => slope > 3).length > HEIGHT * 0.2);
    assert.ok(worn.some(Boolean));
  });

  test('key: no face runs straight for long', () => {
    for (const seed of [1, 5, 9]) {
      const heights = cliff();

      weatherCliffs(heights, { width: WIDTH, height: HEIGHT, cellSize: CELL, isKept: () => false, seed });
      const places = Array.from({ length: HEIGHT }, (_, row) => {
        const column = Array.from({ length: WIDTH }, (__, at) => heights[row * WIDTH + at]).findIndex((value) => value >= 50);
        const [low, high] = [heights[row * WIDTH + column - 1], heights[row * WIDTH + column]];

        return (column - 1 + (50 - low) / (high - low)) * CELL;
      });
      const straightest = Math.min(...Array.from({ length: HEIGHT - 20 }, (_, from) => Math.max(...places.slice(from, from + 20)) - Math.min(...places.slice(from, from + 20))));

      assert.ok(straightest > 4, `seed ${seed}: 200 units of face straight to within ${straightest}`);
    }
  });

  test('what keeps its height, and flat ground, stay as they were', () => {
    const kept = cliff();
    const flat = new Float32Array(WIDTH * HEIGHT).fill(20);

    weatherCliffs(kept, { width: WIDTH, height: HEIGHT, cellSize: CELL, isKept: () => true, seed: 5 });
    weatherCliffs(flat, { width: WIDTH, height: HEIGHT, cellSize: CELL, isKept: () => false, seed: 5 });
    assert.deepStrictEqual(kept, cliff());
    assert.ok(flat.every((value) => value === 20));
  });
});
