import * as assert from 'assert';
import { planExtendAll, toggleNodeExtended } from '../../webview/objectGraph/extendedState';

suite('Extended nodes', () => {
  test('Expand all lists every node as extended and opens every fold, leaving a closed frame closed', () => {
    const planned = planExtendAll({ collapsed: { a: true, 'frame:weapons': true, b: false } }, ['a', 'b', 'c'], true);

    assert.deepStrictEqual(planned, { extended: { a: true, b: true, c: true }, collapsed: { 'frame:weapons': true } });
  });

  test('Collapse all draws every node compact and unfolded', () => {
    const planned = planExtendAll({ collapsed: { a: true, 'frame:weapons': true } }, ['a', 'b'], false);

    assert.deepStrictEqual(planned, { extended: {}, collapsed: { 'frame:weapons': true } });
  });

  test('the button of one node extends a compact node, shows an extended one compact, and unfolds a folded one extended', () => {
    const compact = { collapsed: {}, extended: {} };
    const extended = toggleNodeExtended(compact, 'a');
    const again = toggleNodeExtended(extended, 'a');
    const folded = toggleNodeExtended({ collapsed: { a: true }, extended: { a: true } }, 'a');

    assert.deepStrictEqual(
      [extended.extended.a, again.extended.a, folded.extended.a, folded.collapsed.a],
      [true, false, true, false],
    );
  });
});
