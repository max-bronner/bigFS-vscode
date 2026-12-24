import * as assert from 'assert';
import { getFlowSpeed } from '../../game/mapgen/waterLooks';

suite('Map generator water flow', () => {
  test('key: running water is faster the narrower and the higher it is, and no two bodies need match', () => {
    const brook = getFlowSpeed('stream', 60, 0, 0.5);
    const river = getFlowSpeed('river', 260, 0, 0.5);

    assert.ok(brook > river * 3, `${brook} against ${river}`);
    assert.ok(brook > 0.12 && river < 0.05, `${brook}, ${river}`);
    assert.ok(getFlowSpeed('river', 260, 150, 0.5) > river * 1.4);
    assert.notStrictEqual(getFlowSpeed('river', 150, 0, 0.1), getFlowSpeed('river', 150, 0, 0.9));
    assert.ok(getFlowSpeed('lake', 600, 100, 0.5) < brook / 2);
  });
});
