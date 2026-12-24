import * as assert from 'assert';
import { planLayoutAnchors } from '../../game/mapgen/layoutAnchors';
import { DEFAULT_GENERATOR_SETTINGS } from '../../game/mapgen/generatorSettings';
import { shareOut } from '../../game/mapgen/plan/planSites';

suite('Map generator fair sites', () => {
  test('key: no free start stands in the middle, and two stand well apart', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const { starts, centre, size } = planLayoutAnchors({ ...DEFAULT_GENERATOR_SETTINGS, players: 2, layout: 'free', symmetry: 'none', water: 'lakes', seed }, 400);

      for (const [x, y] of starts) {
        assert.ok(Math.hypot(x - centre[0], y - centre[1]) >= size[0] * 0.2, `seed ${seed}: a start at ${x}, ${y}`);
      }
      assert.ok(Math.hypot(starts[0][0] - starts[1][0], starts[0][1] - starts[1][1]) >= size[0] * 0.4, `seed ${seed}: the starts ${starts.join(' ')}`);
    }
  });

  test('key: sites are shared out, one a side by turns and then one between', () => {
    const starts: [number, number][] = [[0, 0], [1000, 0]];
    const sites: [number, number][] = [[100, 0], [200, 0], [300, 0], [800, 0], [900, 0], [500, 0]];
    const shared = shareOut(sites, starts, (site) => site);

    assert.deepStrictEqual(shared.slice(0, 3).map(([x]) => (x < 450 ? 'first' : x > 550 ? 'second' : 'between')), ['first', 'second', 'between']);
    assert.strictEqual(shared.length, sites.length);
  });
});
