import * as assert from 'assert';
import type { MapThingId } from '../../webview/map/mapSelection';
import {
  buildOutlinerRows,
  getOutlinerKeyResult,
  getThingCentre,
  listOutlinerItems,
  type OutlinerCursor,
  type OutlinerGroup,
  type OutlinerRow,
  type OutlinerView,
} from '../../webview/map/outlinerModel';
import type { MapView, ObjectView } from '../../webview/map/protocol';

const object = (index: number, template: string, properties: [string, string | number][] = [], flags = 0): ObjectView => ({
  index,
  x: index * 10,
  y: 5,
  z: 0,
  angle: 0,
  flags,
  template,
  properties: properties.map(([key, value]) => ({
    key,
    value: typeof value === 'number' ? { type: 'int', value } : { type: 'string', value },
  })),
});

const buildView = (): MapView => ({
  compression: 'none',
  worldInfo: [],
  timeOfDay: undefined,
  lights: undefined,
  teams: [],
  scripts: [],
  cameras: [],
  triggerAreas: [
    { name: 'Ford', id: 0, points: [[0, 0], [30, 0], [0, 30]] },
    { name: 'Gate', id: 1, points: [[0, 0], [10, 0], [10, 10]] },
  ],
  waypointLinks: [],
  sides: [],
  objects: [
    object(0, 'GondorFarm', [['originalOwner', 'PlayerGondor/teamGondor']]),
    object(1, '*Waypoints/Waypoint', [['waypointName', 'Player_1_Start'], ['waypointID', 1]]),
    object(2, '*Waypoints/Waypoint', [['waypointName', 'Camp'], ['waypointID', 2]]),
    object(3, 'RoadDirt', [], 2),
    object(4, 'RoadDirt', [], 4),
    object(5, 'MordorOrc', [['objectName', 'Grishnak'], ['originalOwner', 'PlayerMordor/teamMordor']]),
  ],
  scriptReferences: [],
  water: [{ name: 'Lake', height: 30, points: 4 }],
  rivers: [{ name: '', height: 10, points: 3 }],
  waves: [{ name: 'Shore', height: undefined, points: 2 }],
  allLights: undefined,
  environment: undefined,
  chunks: [],
  problems: [],
});

const ALL: ReadonlySet<OutlinerGroup> = new Set(['objects', 'waypoints', 'areas', 'water', 'roads']);

const view = (overrides: Partial<OutlinerView> = {}): OutlinerView => ({ filter: '', kinds: ALL, expanded: ALL, ...overrides });

const describeRows = (rows: OutlinerRow[]) =>
  rows.map((row) => (row.kind === 'group' ? `${row.isExpanded ? 'v' : '>'} ${row.label}` : `  ${row.item.label} · ${row.item.detail}`));

const press = (key: string, modifiers: { shiftKey?: boolean; ctrlKey?: boolean } = {}) => ({ key, shiftKey: false, ctrlKey: false, ...modifiers });

suite('Map outliner', () => {
  test('things are grouped by kind, road points become segments and start positions are marked', () => {
    const rows = buildOutlinerRows(listOutlinerItems(buildView()), view());

    assert.deepStrictEqual(describeRows(rows), [
      'v Objects (2)',
      '  GondorFarm · ',
      '  MordorOrc · Grishnak',
      'v Waypoints (2)',
      '  Player_1_Start · #1',
      '  Camp · #2',
      'v Trigger areas (2)',
      '  Ford · 3 points',
      '  Gate · 3 points',
      'v Water (1) · Rivers (1) · Waves (1)',
      '  Lake · lake · 4 points',
      '  River 1 · river · 3 cross-sections',
      '  Shore · waves · 2 points',
      'v Roads (1)',
      '  RoadDirt · segment 1',
    ]);

    const items = rows.flatMap((row) => (row.kind === 'item' ? [row.item] : []));

    assert.deepStrictEqual(
      items.filter((item) => item.isStart).map((item) => item.id),
      ['object:1'],
    );
    assert.deepStrictEqual(
      items.filter((item) => item.isReadOnly).map((item) => item.id),
      [],
    );
  });

  test('a closed group shows only its heading, and a kind switched off shows nothing', () => {
    const rows = buildOutlinerRows(listOutlinerItems(buildView()), view({ expanded: new Set(['areas']), kinds: new Set(['objects', 'areas']) }));

    assert.deepStrictEqual(describeRows(rows), ['> Objects (2)', 'v Trigger areas (2)', '  Ford · 3 points', '  Gate · 3 points']);
  });

  test('the filter matches name, template or team, opens the groups it leaves something in and hides the rest', () => {
    const items = listOutlinerItems(buildView());
    const filtered = (filter: string) => describeRows(buildOutlinerRows(items, view({ filter, expanded: new Set() })));

    assert.deepStrictEqual(filtered('grish'), ['v Objects (1)', '  MordorOrc · Grishnak']);
    assert.deepStrictEqual(filtered('TEAMGONDOR'), ['v Objects (1)', '  GondorFarm · ']);
    assert.deepStrictEqual(filtered('farm'), ['v Objects (1)', '  GondorFarm · ']);
    assert.deepStrictEqual(filtered('ga'), ['v Trigger areas (1)', '  Gate · 3 points']);
    assert.deepStrictEqual(filtered('nothing of the sort'), []);
  });

  test('Up and Down select the row they reach alone, Shift extends from the anchor, Ctrl only moves the focus', () => {
    const rows = buildOutlinerRows(listOutlinerItems(buildView()), view());
    const start: OutlinerCursor = { focus: 1, anchor: 1 };
    const down = getOutlinerKeyResult(rows, new Set(['object:0']), start, press('ArrowDown'))!;

    assert.deepStrictEqual(down.cursor, { focus: 2, anchor: 2 });
    assert.deepStrictEqual([...down.selection!], ['object:5']);

    const extended = getOutlinerKeyResult(rows, down.selection!, { focus: 4, anchor: 1 }, press('ArrowDown', { shiftKey: true }))!;

    assert.deepStrictEqual([...extended.selection!], ['object:0', 'object:5', 'object:1', 'object:2']);
    assert.deepStrictEqual(extended.cursor, { focus: 5, anchor: 1 });

    const moved = getOutlinerKeyResult(rows, extended.selection!, extended.cursor, press('ArrowDown', { ctrlKey: true }))!;

    assert.deepStrictEqual(moved.cursor, { focus: 6, anchor: 1 });
    assert.strictEqual(moved.selection, undefined);

    const up = getOutlinerKeyResult(rows, new Set(), { focus: 0, anchor: 0 }, press('ArrowUp'))!;

    assert.deepStrictEqual(up.cursor, { focus: 0, anchor: 0 });
  });

  test('Ctrl+Space toggles the focused row, Space selects it alone, and a heading opens and closes', () => {
    const rows = buildOutlinerRows(listOutlinerItems(buildView()), view());
    const selection = new Set<MapThingId>(['object:0', 'object:5']);
    const toggled = getOutlinerKeyResult(rows, selection, { focus: 2, anchor: 2 }, press(' ', { ctrlKey: true }))!;

    assert.deepStrictEqual([...toggled.selection!], ['object:0']);
    assert.deepStrictEqual([...getOutlinerKeyResult(rows, selection, { focus: 1, anchor: 1 }, press(' '))!.selection!], ['object:0']);
    assert.strictEqual(getOutlinerKeyResult(rows, selection, { focus: 0, anchor: 0 }, press('Enter'))!.toggleGroup, 'objects');
    assert.strictEqual(getOutlinerKeyResult(rows, selection, { focus: 0, anchor: 0 }, press('ArrowLeft'))!.toggleGroup, 'objects');
    assert.strictEqual(getOutlinerKeyResult(rows, selection, { focus: 0, anchor: 0 }, press('ArrowRight')), undefined);
  });

  test('Enter goes to a thing, Left reaches its heading, and F2, Delete and Insert ask for their action', () => {
    const rows = buildOutlinerRows(listOutlinerItems(buildView()), view());
    const at = (key: string, focus: number) => getOutlinerKeyResult(rows, new Set(), { focus, anchor: focus }, press(key));

    assert.strictEqual(at('Enter', 7)!.action, 'goTo');
    assert.deepStrictEqual(at('ArrowLeft', 8)!.cursor, { focus: 6, anchor: 6 });
    assert.strictEqual(at('F2', 7)!.action, 'rename');
    assert.strictEqual(at('Delete', 7)!.action, 'delete');
    assert.strictEqual(at('Insert', 1)!.action, 'duplicate');
    assert.strictEqual(at('a', 1), undefined);
  });

  test('Go to takes an object to its place and an area to the middle of its points', () => {
    const map = buildView();

    assert.deepStrictEqual(getThingCentre(map, undefined, 'object:5'), [50, 5]);
    assert.deepStrictEqual(getThingCentre(map, undefined, 'area:0'), [10, 10]);
    assert.deepStrictEqual(getThingCentre(map, undefined, 'road:0'), [30, 5]);
    assert.strictEqual(getThingCentre(map, undefined, 'wave:0'), undefined);
    assert.strictEqual(getThingCentre(map, undefined, 'area:9'), undefined);
  });
});
