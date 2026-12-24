import * as assert from 'assert';
import { DEFAULT_LAYOUTS, createLayoutStore, readWindowTools } from '../../webview/map/barLayout';
import type { WindowKind } from '../../webview/map/barLayout';
import {
  MAP_TOOLS,
  findToolByKey,
  TOOL_HELP,
  fitToolToView,
  formatToolTitle,
  getToolTab,
  isToolEnabled,
} from '../../webview/map/mapTools';
import {
  combineSelection,
  describeSelection,
  getCombine,
  getLastSelected,
  pruneSelection,
  selectInBox,
  toAreaId,
  toObjectId,
} from '../../webview/map/mapSelection';
import type { MapThingId } from '../../webview/map/mapSelection';
import { createToolRouter, getPageKeyAction } from '../../webview/map/toolRouter';
import type { PageKey } from '../../webview/map/toolRouter';

const WRITABLE_3D = { view: '3d', readOnly: false } as const;

const key = (pressed: string, modifiers: Partial<PageKey> = {}): PageKey => ({
  key: pressed,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  repeat: false,
  ...modifiers,
});

const pointer = (button = 0) => ({ button, altKey: false }) as PointerEvent;

suite('Map tools', () => {
  test('the strip lists Create on 0, Select to Map brush on 1 to 7, Scripts on 9 and Play on 8, and every tool is built', () => {
    assert.deepStrictEqual(
      MAP_TOOLS.map((tool) => `${tool.label} · ${tool.key}`),
      ['Create · 0', 'Select · 1', 'Waypoints · 2', 'Areas · 3', 'Water · 4', 'Roads · 5', 'Terrain · 6', 'Map brush · 7', 'Scripts · 9', 'Play · 8'],
    );
    assert.deepStrictEqual(
      MAP_TOOLS.filter((tool) => isToolEnabled(tool.id, WRITABLE_3D)).map((tool) => tool.id),
      ['create', 'select', 'waypoints', 'areas', 'water', 'roads', 'terrain', 'scatter', 'scripts', 'play'],
    );
    assert.strictEqual(findToolByKey('0')?.id, 'create');
    assert.strictEqual(findToolByKey('8')?.id, 'play');
    assert.strictEqual(formatToolTitle('roads', WRITABLE_3D), 'Roads · 5');
    assert.strictEqual(formatToolTitle('roads', { view: '2d', readOnly: true }), 'Roads · 5 · not on a read-only map');
    assert.strictEqual(formatToolTitle('water', { view: '3d', readOnly: true }), 'Water · 4 · not on a read-only map');
    assert.strictEqual(formatToolTitle('waypoints', { view: '3d', readOnly: true }), 'Waypoints · 2 · not on a read-only map');
    assert.strictEqual(formatToolTitle('select', WRITABLE_3D), 'Select · 1');
  });

  test('the 2D view has no Play, and a read-only map keeps Select, Scripts and Play', () => {
    assert.strictEqual(isToolEnabled('play', { view: '2d', readOnly: false }), false);
    assert.strictEqual(fitToolToView('play', '2d'), 'select');
    assert.strictEqual(fitToolToView('play', '3d'), 'play');
    assert.strictEqual(isToolEnabled('select', { view: '3d', readOnly: true }), true);
    assert.strictEqual(isToolEnabled('scripts', { view: '2d', readOnly: true }), true);
    assert.strictEqual(isToolEnabled('play', { view: '3d', readOnly: true }), true);
  });

  test('the tab follows the tool: the playground for Play, the script view for Scripts, the map for every other tool', () => {
    assert.strictEqual(getToolTab('play'), 'playground');
    assert.strictEqual(getToolTab('scripts'), 'script');
    for (const tool of MAP_TOOLS.filter((candidate) => candidate.id !== 'play' && candidate.id !== 'scripts')) {
      assert.strictEqual(getToolTab(tool.id), 'objects', tool.id);
    }
  });

  test('the help lists every tool from the same table as the strip', () => {
    assert.strictEqual(TOOL_HELP.length, MAP_TOOLS.length);
    assert.deepStrictEqual(TOOL_HELP[1], ['1', 'Select: select, move and turn objects and areas']);
    assert.deepStrictEqual(TOOL_HELP[2], ['2', 'Waypoints: place and link waypoints']);
    assert.deepStrictEqual(TOOL_HELP[5], ['5', 'Roads: lay, join, reshape and delete roads']);
    assert.ok(TOOL_HELP.every(([, line]) => !line.endsWith('(coming in a later version)')));
  });

  test('the tool is kept with the layout of each window kind and view, and read back', () => {
    let held: unknown;
    const sent: [WindowKind, unknown][] = [];
    const page = { getState: () => held, setState: (next: unknown) => (held = next) };
    const kept = { values: { ...DEFAULT_LAYOUTS }, set: (kind: WindowKind, value: unknown) => sent.push([kind, value]) };
    const store = createLayoutStore(page, kept);

    assert.strictEqual(store.tool, 'select');
    store.setView('3d');
    store.setTool('play');
    assert.strictEqual(store.tool, 'play');
    store.setView('2d');
    assert.strictEqual(store.tool, 'select');
    assert.strictEqual(readWindowTools(held).docked['3d'], 'play');
    assert.strictEqual(readWindowTools(sent.at(-1)?.[1] && { docked: sent.at(-1)![1] }).docked['3d'], 'play');

    const rebuilt = createLayoutStore(page, kept);

    rebuilt.setView('3d');
    assert.strictEqual(rebuilt.tool, 'play');
    assert.strictEqual(readWindowTools({ docked: { '3d': { tool: 'nonsense' } } }).docked['3d'], 'select');
  });
});

suite('Map selection', () => {
  const selected = (...ids: MapThingId[]) => new Set<MapThingId>(ids);

  test('a click replaces the selection, Shift adds and Ctrl toggles', () => {
    const start = selected(toObjectId(1), toAreaId(0));

    assert.strictEqual(getCombine({ shiftKey: false, ctrlKey: false }), 'replace');
    assert.strictEqual(getCombine({ shiftKey: true, ctrlKey: false }), 'add');
    assert.strictEqual(getCombine({ shiftKey: true, ctrlKey: true }), 'toggle');
    assert.deepStrictEqual([...combineSelection(start, [toObjectId(2)], 'replace')], ['object:2']);
    assert.deepStrictEqual([...combineSelection(start, [toObjectId(2)], 'add')], ['object:1', 'area:0', 'object:2']);
    assert.deepStrictEqual([...combineSelection(start, [toObjectId(1)], 'toggle')], ['area:0']);
    assert.deepStrictEqual([...combineSelection(start, [], 'replace')], []);
    assert.deepStrictEqual([...combineSelection(start, [], 'add')], ['object:1', 'area:0']);
  });

  test('the object added last is the one the details show', () => {
    const start = selected(toObjectId(4), toObjectId(1));

    assert.strictEqual(getLastSelected(start, 'object'), 1);
    assert.strictEqual(getLastSelected(combineSelection(start, [toObjectId(4)], 'add'), 'object'), 4);
    assert.strictEqual(getLastSelected(start, 'area'), undefined);
  });

  test('a box holds the objects whose point and the areas whose every point lie in it', () => {
    const things = selectInBox(
      [
        { id: toObjectId(0), points: [[10, 10]] },
        { id: toObjectId(1), points: [[50, 50]] },
        { id: toAreaId(0), points: [[5, 5], [20, 5], [20, 20]] },
        { id: toAreaId(1), points: [[5, 5], [80, 5], [20, 20]] },
      ],
      [0, 0, 30, 30],
    );

    assert.deepStrictEqual(things, ['object:0', 'area:0']);
  });

  test('a map read again drops what it no longer holds, and the status says what is selected', () => {
    assert.deepStrictEqual([...pruneSelection(selected(toObjectId(0), toObjectId(5), toAreaId(1)), { object: 3, area: 1 })], [
      'object:0',
    ]);
    assert.strictEqual(describeSelection(selected(toObjectId(0), toObjectId(2), toObjectId(3))), '3 objects selected');
    assert.strictEqual(describeSelection(selected(toObjectId(0), toAreaId(2))), '1 object and 1 area selected');
    assert.strictEqual(describeSelection(selected()), 'Nothing selected');
  });
});

suite('Map tool router', () => {
  test('a press reaches the active tool alone: the playground under Play, the map under Select', () => {
    const reached: string[] = [];
    const router = createToolRouter('select');

    router.setHandler('select', '3d', { pointerdown: () => reached.push('map') });
    router.setHandler('play', '3d', {
      pointerdown: () => reached.push('playground'),
      claimsPointer: () => true,
    });

    router.dispatch('3d', 'pointerdown', pointer());
    assert.deepStrictEqual(reached, ['map']);
    assert.strictEqual(router.claimsPointer('3d', pointer()), false);

    router.setTool('play');
    router.dispatch('3d', 'pointerdown', pointer());
    assert.deepStrictEqual(reached, ['map', 'playground']);
    assert.strictEqual(router.claimsPointer('3d', pointer()), true);

    router.dispatch('2d', 'pointerdown', pointer());
    assert.deepStrictEqual(reached, ['map', 'playground']);
  });

  test('digits pick tools, but not while a field takes the keys', () => {
    assert.deepStrictEqual(getPageKeyAction(key('0'), false, WRITABLE_3D), { kind: 'tool', tool: 'create' });
    assert.deepStrictEqual(getPageKeyAction(key('8'), false, WRITABLE_3D), { kind: 'tool', tool: 'play' });
    assert.deepStrictEqual(getPageKeyAction(key('1'), false, WRITABLE_3D), { kind: 'tool', tool: 'select' });
    assert.strictEqual(getPageKeyAction(key('1'), true, WRITABLE_3D), undefined);
    assert.strictEqual(getPageKeyAction(key('0'), true, WRITABLE_3D), undefined);
    assert.strictEqual(getPageKeyAction(key('1', { repeat: true }), false, WRITABLE_3D), undefined);
    assert.deepStrictEqual(getPageKeyAction(key('7'), false, WRITABLE_3D), { kind: 'tool', tool: 'scatter' });
    assert.deepStrictEqual(getPageKeyAction(key('9'), false, WRITABLE_3D), { kind: 'tool', tool: 'scripts' });
    assert.deepStrictEqual(getPageKeyAction(key('2'), false, WRITABLE_3D), { kind: 'tool', tool: 'waypoints' });
    assert.deepStrictEqual(getPageKeyAction(key('4'), false, WRITABLE_3D), { kind: 'tool', tool: 'water' });
    assert.deepStrictEqual(getPageKeyAction(key('5'), false, WRITABLE_3D), { kind: 'tool', tool: 'roads' });
    assert.deepStrictEqual(getPageKeyAction(key('8'), false, { view: '2d', readOnly: false }), { kind: 'toolRefused', tool: 'play' });
  });

  test('Ctrl+A selects all and Ctrl+Shift+A none, unless a field takes the keys', () => {
    assert.deepStrictEqual(getPageKeyAction(key('a', { ctrlKey: true }), false, WRITABLE_3D), { kind: 'selectAll' });
    assert.deepStrictEqual(getPageKeyAction(key('A', { ctrlKey: true, shiftKey: true }), false, WRITABLE_3D), {
      kind: 'selectNone',
    });
    assert.strictEqual(getPageKeyAction(key('a', { ctrlKey: true }), true, WRITABLE_3D), undefined);
    assert.strictEqual(getPageKeyAction(key('s', { ctrlKey: true }), false, WRITABLE_3D), undefined);
  });
});
