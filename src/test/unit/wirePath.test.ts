import * as assert from 'assert';
import { getWirePath } from '../../webview/shared/plane/wirePath';

const readHeights = (path: string) =>
  path
    .replace(/[MC]/g, ' ')
    .trim()
    .split(/\s+/)
    .map((point) => Number(point.split(',')[1]));

const getMiddleHeight = (path: string) => {
  const [y0, y1, y2, y3] = readHeights(path);

  return (y0 + 3 * y1 + 3 * y2 + y3) / 8;
};

suite('Wire path', () => {
  test('a wire to a node on its right stays level at its ends', () => {
    assert.deepStrictEqual(readHeights(getWirePath({ x: 100, y: 50 }, { x: 400, y: 80 })).slice(1, 3), [50, 80]);
  });

  test('a wire to a node on its left arcs above both instead of running behind them', () => {
    const [, first, second] = readHeights(getWirePath({ x: 400, y: 50 }, { x: 100, y: 80 }));

    assert.ok(first < 50 - 50 && second < 80 - 50, `control points at ${first} and ${second} rise clear of the ports`);
  });

  test('a wire from a low port of a tall node arcs above the top of the higher node', () => {
    const middle = getMiddleHeight(getWirePath({ x: 700, y: 500 }, { x: 100, y: 30 }, 0));

    assert.ok(middle < 0, `the arc's middle at ${middle} passes above the nodes' top at 0`);
  });
});
