import * as assert from 'assert';
import { pareSpikes } from '../../game/mapgen/terrain/pareSpikes';

suite('Map generator rock spikes', () => {
  const SIZE = 20;
  const build = (at: (column: number, row: number) => number) => Float32Array.from({ length: SIZE * SIZE }, (_, index) => at(index % SIZE, Math.floor(index / SIZE)));

  test('key: a needle and a thin fin of rock are pared to the ground around them', () => {
    const heights = build((column, row) => ((column === 5 && row === 5) || (column >= 10 && column <= 11 && row < 12) ? 200 : 20));
    const pared = pareSpikes(heights, SIZE, SIZE);

    assert.ok(pared > 0);
    assert.ok(heights.every((height) => height === 20), `${Math.max(...heights)} left standing`);
  });

  test('a cliff, its corner, a ramp and a kept sample stay as they were', () => {
    const cliff = build((column, row) => (column >= 8 && row >= 8 ? 200 : 20 + column * 4));
    const heights = cliff.slice();
    const spiked = build((column, row) => (column === 3 && row === 3 ? 200 : 20));

    assert.strictEqual(pareSpikes(heights, SIZE, SIZE), 0);
    assert.deepStrictEqual(heights, cliff);
    assert.strictEqual(pareSpikes(spiked, SIZE, SIZE, (at) => at === 3 * SIZE + 3), 0);
  });
});
