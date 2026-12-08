import * as assert from 'assert';
import { getPositionsCentre, orderDraws } from '../../webview/shared/orderDraws';

const draw = (id: string, blend: 'opaque' | 'alpha' | 'additive', sortLevel = 0, distance = 0) => ({
  id,
  blend,
  sortLevel,
  distance,
});

suite('Draw order', () => {
  test('opaque draws come first, in the order given', () => {
    const ordered = orderDraws([
      draw('glow', 'additive', 1),
      draw('wall', 'opaque', 0, 5),
      draw('roof', 'opaque', 0, 50),
    ]);

    assert.deepStrictEqual(
      ordered.map(({ id }) => id),
      ['wall', 'roof', 'glow'],
    );
  });

  test('blended draws with a sort level go from the highest level down, equal levels in the order given', () => {
    const ordered = orderDraws([
      draw('c', 'alpha', 3),
      draw('a1', 'additive', 1),
      draw('b', 'alpha', 2),
      draw('a2', 'alpha', 1),
      draw('top', 'alpha', 32),
    ]);

    assert.deepStrictEqual(
      ordered.map(({ id }) => id),
      ['top', 'c', 'b', 'a1', 'a2'],
    );
  });

  test('blended draws of level 0 come last, the farthest first', () => {
    const ordered = orderDraws([
      draw('near', 'alpha', 0, 10),
      draw('leveled', 'alpha', 1, 1),
      draw('far', 'additive', 0, 300),
      draw('middle', 'alpha', 0, 40),
      draw('middle too', 'alpha', 0, 40),
    ]);

    assert.deepStrictEqual(
      ordered.map(({ id }) => id),
      ['leveled', 'far', 'middle', 'middle too', 'near'],
    );
  });

  test('the draws given are left as they were', () => {
    const given = [draw('x', 'alpha', 2), draw('y', 'opaque'), draw('z', 'alpha', 0, 3)];

    orderDraws(given);
    assert.deepStrictEqual(
      given.map(({ id }) => id),
      ['x', 'y', 'z'],
    );
  });

  test('an opaque draw sorts ahead of blended ones whatever its level', () => {
    const ordered = orderDraws([draw('glass', 'alpha', 0), draw('stone', 'opaque', 32)]);

    assert.strictEqual(ordered[0].id, 'stone');
  });

  test('the centre of positions is the middle of their box', () => {
    assert.deepStrictEqual(getPositionsCentre(new Float32Array([0, 0, 0, 4, -2, 10, 2, 6, 1])), [2, 2, 5]);
    assert.deepStrictEqual(getPositionsCentre(new Float32Array(0)), [0, 0, 0]);
  });
});
