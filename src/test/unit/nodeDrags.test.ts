import * as assert from 'assert';
import type { Plane, Point } from '../../webview/shared/plane/plane';
import type { PlacedNode, PlaneNodes } from '../../webview/shared/plane/planeNodes';
import { createNodeDrags, listNodesInBox } from '../../webview/shared/plane/nodeDrags';
import type { NodeDragEnd } from '../../webview/shared/plane/nodeDrags';
import { createViewFit } from '../../webview/shared/plane/viewFit';

const card = (id: string, x: number, y: number, width = 100, height = 50): PlacedNode =>
  ({ id, x, y, width, height, view: {} as HTMLElement });

const createNodes = (cards: readonly PlacedNode[]): PlaneNodes => ({
  list: () => [...cards],
  find: (id) => cards.find((each) => each.id === id),
});

const createFakePlane = (zoom = 1) => {
  const zooms: { level: number; anchor?: Point }[] = [];
  const plane = {
    zoom,
    toPlane: (x: number, y: number) => ({ x, y }),
    zoomTo: (level: number, anchor?: Point) => zooms.push({ level, anchor }),
  } as unknown as Plane;

  return { plane, zooms };
};

const withPointer = (run: (send: (type: string, clientX: number, clientY: number) => void) => void) => {
  const global = globalThis as { document?: unknown };
  const saved = global.document;
  const listeners = new Map<string, Set<(event: unknown) => void>>();

  global.document = {
    addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, (listeners.get(type) ?? new Set()).add(listener)),
    removeEventListener: (type: string, listener: (event: unknown) => void) => listeners.get(type)?.delete(listener),
  };
  try {
    run((type, clientX, clientY) => {
      for (const listener of [...(listeners.get(type) ?? [])]) {
        listener({ type, clientX, clientY });
      }
    });
  } finally {
    global.document = saved;
  }
};

const createDrags = ({ positions, drawn, selected, isSnapping = false, zoom = 1 }: {
  positions: Record<string, Point>;
  drawn: readonly string[];
  selected: string[];
  isSnapping?: boolean;
  zoom?: number;
}) => {
  const selection = new Set(selected);
  const placed: Record<string, Point> = {};
  const moves: string[][] = [];
  const nodes = createNodes(drawn.map((id) => card(id, positions[id].x, positions[id].y)));
  const drags = createNodeDrags({
    plane: createFakePlane(zoom).plane,
    viewport: {} as HTMLElement,
    background: [],
    nodes,
    selected: selection,
    getPosition: (id) => positions[id],
    setSelection: (ids) => {
      selection.clear();
      for (const id of ids) {
        selection.add(id);
      }
    },
    isSnapping: () => isSnapping,
    placeNode: (id, at) => (placed[id] = at),
    onMoved: (ids) => moves.push([...ids]),
    closeMenu: () => undefined,
  });

  return { drags, placed, moves, selection };
};

const press = (clientX: number, clientY: number, shiftKey = false) =>
  ({ clientX, clientY, shiftKey, preventDefault: () => undefined }) as unknown as PointerEvent;

suite('Node drags', () => {
  test('the selection moves by a distance from where it started, on the grid only when snapping', () => {
    const positions = { a: { x: 0, y: 0 }, b: { x: 33, y: 7 } };
    const free = createDrags({ positions, drawn: ['a', 'b'], selected: ['a', 'b'] });
    const snapped = createDrags({ positions, drawn: ['a', 'b'], selected: ['a', 'b'], isSnapping: true });

    free.drags.moveSelection(12, 9, positions);
    snapped.drags.moveSelection(12, 9, positions);
    assert.deepStrictEqual(free.placed, { a: { x: 12, y: 9 }, b: { x: 45, y: 16 } });
    assert.deepStrictEqual(snapped.placed, { a: { x: 20, y: 0 }, b: { x: 40, y: 20 } });
    assert.deepStrictEqual(free.moves, [['a', 'b']]);
  });

  test('a drag moves every selected node, a hidden one too, by the pointer travel at the zoom, and ends with where each started', () => {
    const positions = { shown: { x: 100, y: 100 }, hidden: { x: 400, y: 0 } };
    const { drags, placed, selection } = createDrags({ positions, drawn: ['shown'], selected: ['shown', 'hidden'], zoom: 2 });
    const ends: NodeDragEnd[] = [];
    let selectedAtStart: string[] = [];

    withPointer((send) => {
      drags.startNodeDrag('shown', press(10, 10), {
        start: () => (selectedAtStart = [...selection]),
        end: (ended) => ends.push(ended),
      });
      send('pointermove', 30, 50);
      send('pointerup', 30, 50);
    });
    assert.deepStrictEqual(selectedAtStart, ['shown', 'hidden']);
    assert.deepStrictEqual(placed, { shown: { x: 110, y: 120 }, hidden: { x: 410, y: 20 } });
    assert.strictEqual(ends.length, 1);
    assert.deepStrictEqual({ ...ends[0], event: undefined }, { event: undefined, isCancelled: false, hasMoved: true, from: positions });
  });

  test('a press on a node outside the selection selects it alone before following the pointer', () => {
    const positions = { a: { x: 0, y: 0 }, b: { x: 200, y: 0 } };
    const { drags, selection } = createDrags({ positions, drawn: ['a', 'b'], selected: ['a'] });
    const ends: NodeDragEnd[] = [];

    withPointer((send) => {
      drags.startNodeDrag('b', press(0, 0), { end: (ended) => ends.push(ended) });
      send('pointercancel', 0, 0);
    });
    assert.deepStrictEqual([...selection], ['b']);
    assert.deepStrictEqual({ ...ends[0], event: undefined }, { event: undefined, isCancelled: true, hasMoved: false, from: { b: positions.b } });
  });

  test('a box selects the cards it touches, drawn from either corner', () => {
    const cards = [card('inside', 10, 10), card('edge', 150, 40), card('beyond', 400, 400), card('touching', -90, 0)];
    const ids = (a: Point, b: Point) => listNodesInBox(cards, a, b).map((each) => each.id);

    assert.deepStrictEqual(ids({ x: 0, y: 0 }, { x: 200, y: 100 }), ['inside', 'edge', 'touching']);
    assert.deepStrictEqual(ids({ x: 200, y: 100 }, { x: 0, y: 0 }), ['inside', 'edge', 'touching']);
    assert.deepStrictEqual(ids({ x: 300, y: 300 }, { x: 350, y: 350 }), []);
  });

  test('zooming keeps the centre of the selected cards still, the viewport centre when none is selected', () => {
    const { plane, zooms } = createFakePlane();
    const selected = new Set(['a', 'b']);
    const viewFit = createViewFit({ plane, viewport: {} as HTMLElement, nodes: createNodes([card('a', 0, 0), card('b', 300, 100, 100, 100), card('c', 900, 900)]), selected });

    viewFit.zoomToLevel(1);
    selected.clear();
    viewFit.zoomToLevel(2);
    assert.deepStrictEqual(zooms, [{ level: 1, anchor: { x: 200, y: 100 } }, { level: 2, anchor: undefined }]);
  });
});
