import * as assert from 'assert';
import type { GraphNode } from '../../game/objects/objectGraph';
import { createNodeViewCache } from '../../webview/objectGraph/nodeViewCache';

const node = (id: string, title = id): GraphNode =>
  ({ id, kind: 'definition', keyword: 'Weapon', namespace: 'Weapon', title, rows: [], slots: [], sections: [], summaries: [] }) as unknown as GraphNode;

suite('nodeViewCache', () => {
  test('keeps the view of a node drawn as before, though sent again as a new copy, and creates the rest anew', () => {
    const cache = createNodeViewCache<string>();
    let created = 0;
    const draw = (each: GraphNode, drawnAs = 'open') => cache.take(each, drawnAs, () => `${each.id} view ${++created}`);

    draw(node('a'));
    draw(node('b'));
    draw(node('c'));
    draw(node('d'));
    cache.sweep();

    const second = [draw(node('a')), draw(node('b', 'Renamed')), draw(node('c'), 'collapsed')];

    cache.sweep();
    const third = draw(node('d'));

    assert.deepStrictEqual([...second, third], ['a view 1', 'b view 5', 'c view 6', 'd view 7']);
  });
});
