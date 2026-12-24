import * as assert from 'assert';
import { NODE_WIDTH } from '../../game/objects/objectGraphLayout';
import type { PageState } from '../../webview/objectGraph/pageState';
import { createPlacedNodes } from '../../webview/objectGraph/placedNodes';
import { getNodeBounds } from '../../webview/shared/plane/planeNodes';

const createState = (nodes: Record<string, { height: number; at?: { x: number; y: number } }>) =>
  ({
    positions: Object.fromEntries(Object.entries(nodes).flatMap(([id, { at }]) => (at ? [[id, at]] : []))),
    views: new Map(Object.entries(nodes).map(([id, { height }]) => [id, { node: { id }, view: { id }, measure: { height } }])),
  }) as unknown as PageState;

suite('Placed nodes', () => {
  test('a graph node is read as a card as wide as every node, as tall as measured, where it is placed now', () => {
    const state = createState({ object: { height: 120, at: { x: 10, y: 20 } }, weapon: { height: 60, at: { x: 400, y: -30 } } });
    const nodes = createPlacedNodes(state);

    const { view, ...box } = nodes.find('weapon')!;

    assert.strictEqual(view, state.views.get('weapon')!.view);
    assert.deepStrictEqual(box, { id: 'weapon', x: 400, y: -30, width: NODE_WIDTH, height: 60 });
    state.positions.weapon = { x: 0, y: 0 };
    assert.strictEqual(nodes.find('weapon')?.x, 0);
  });

  test('a node drawn but not placed, or not drawn, is no card', () => {
    const state = createState({ object: { height: 120, at: { x: 10, y: 20 } }, stub: { height: 40 } });
    const nodes = createPlacedNodes(state);

    assert.deepStrictEqual(nodes.list().map((node) => node.id), ['object']);
    assert.strictEqual(nodes.find('stub'), undefined);
    assert.strictEqual(nodes.find('gone'), undefined);
  });

  test('the bounds of cards reach from the leftmost and highest edge to the rightmost and lowest', () => {
    const state = createState({ object: { height: 120, at: { x: 10, y: 20 } }, weapon: { height: 60, at: { x: 400, y: -30 } } });

    assert.deepStrictEqual(getNodeBounds(createPlacedNodes(state).list()), { minX: 10, minY: -30, maxX: 400 + NODE_WIDTH, maxY: 140 });
  });
});
