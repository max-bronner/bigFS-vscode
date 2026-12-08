import * as assert from 'assert';
import { applyMapEdit } from '../../formats/map/mapEdit';
import type { MapEdit } from '../../formats/map/mapEdit';
import { parseMap } from '../../formats/map/mapFile';
import type { MapFile } from '../../formats/map/mapFile';
import { PASTE_TURN, getEditAidKeyAction } from '../../webview/map/editAidKeys';
import type { EditAidKey } from '../../webview/map/editAidKeys';
import { MAX_GRID_LINES, getGridStep, listGridLines } from '../../webview/map/gridLines';
import { addThings, createHideLockState, getObjectKey, indexHideLock, isAreaPickable, isObjectPickable } from '../../webview/map/hideLock';
import {
  CLIPBOARD_HEADER,
  PASTE_OFF_MAP,
  buildPasteBatch,
  copyToClipboard,
  formatClipboard,
  parseClipboard,
  placeClipboardPoint,
} from '../../webview/map/mapClipboard';
import type { MapClipboard } from '../../webview/map/mapClipboard';
import { formatMeasurement, measure } from '../../webview/map/measure';
import type { DictEntryView, ObjectView, TriggerAreaView } from '../../webview/map/protocol';
import { buildTemplateReplace, listInAreas, listOfTemplate, listSimilar } from '../../webview/map/selectBy';
import { buildMap } from './mapSynth';

const WAYPOINT = '*Waypoints/Waypoint';

const string = (key: string, value: string): DictEntryView => ({ key, value: { type: 'string', value } });
const int = (key: string, value: number): DictEntryView => ({ key, value: { type: 'int', value } });

const object = (index: number, fields: Partial<ObjectView> = {}): ObjectView => ({
  index,
  x: 0,
  y: 0,
  z: 0,
  angle: 0,
  flags: 0,
  template: 'GondorFighter',
  properties: [],
  ...fields,
});

const waypoint = (index: number, id: number, name: string, x: number, y: number): ObjectView =>
  object(index, { template: WAYPOINT, x, y, properties: [int('waypointID', id), string('waypointName', name)] });

const area = (name: string, id: number, points: [number, number][]): TriggerAreaView => ({ name, id, points });

const EXTENT = [-1000, -1000, 1000, 1000] as const;

const toPageMap = (map: MapFile) => ({
  objects: map.objects.map(
    (each): ObjectView => ({
      index: each.index,
      x: each.x,
      y: each.y,
      z: each.z,
      angle: each.angle,
      flags: each.flags,
      template: each.template,
      properties: each.properties.entries.map(({ key, value }) => ({ key, value })),
    }),
  ),
  triggerAreas: map.triggerAreas.map(({ name, id, points }) => ({ name, id, points })),
});

const read = (properties: readonly { key: string; value: { value: unknown } }[], key: string) =>
  properties.find((entry) => entry.key === key)?.value.value;

suite('Map clipboard', () => {
  const objects = [
    object(0, { x: 100, y: 200, z: 3, angle: 1, template: 'GondorFighter', properties: [string('objectName', 'Guard'), string('uniqueID', 'GondorFighter 4'), { key: 'objectPrototypeScale', value: { type: 'real', value: 0.8 } }] }),
    waypoint(1, 5, 'Path', 120, 200),
    waypoint(2, 6, 'Path 2', 140, 200),
    waypoint(3, 7, 'Lonely', 900, 900),
  ];
  const links = [
    { from: 5, to: 6 },
    { from: 6, to: 7 },
  ];
  const areas = [area('Gate', 3, [[100, 180], [140, 180], [140, 220]])];

  test('copies places relative to the middle of what was copied, with everything an object carries', () => {
    const clipboard = copyToClipboard(objects, areas, links, [0, 1, 2], [0])!;

    assert.deepStrictEqual(
      clipboard.objects.map(({ dx, dy }) => [dx, dy]),
      [
        [-20, 0],
        [0, 0],
        [20, 0],
      ],
    );
    assert.deepStrictEqual(clipboard.areas[0].points, [
      [-20, -20],
      [20, -20],
      [20, 20],
    ]);
    assert.strictEqual(clipboard.objects[0].z, 3);
    assert.strictEqual(clipboard.objects[0].angle, 1);
    assert.strictEqual(read(clipboard.objects[0].properties, 'objectPrototypeScale'), 0.8);
    assert.deepStrictEqual(clipboard.links, [{ from: 1, to: 2 }]);
  });

  test('copies nothing for a selection of road points only', () => {
    assert.strictEqual(copyToClipboard([object(0, { flags: 2 })], [], [], [0], []), undefined);
  });

  test('reads its own text back, and nothing from other text or damaged JSON', () => {
    const clipboard = copyToClipboard(objects, areas, links, [0, 1, 2], [0])!;
    const text = formatClipboard(clipboard);

    assert.ok(text.startsWith(`${CLIPBOARD_HEADER}\n`));
    assert.deepStrictEqual(parseClipboard(text), clipboard);
    assert.deepStrictEqual(parseClipboard(text.replace('\n', '\r\n')), clipboard);
    assert.strictEqual(parseClipboard('GondorFighter'), undefined);
    assert.strictEqual(parseClipboard(`${CLIPBOARD_HEADER}\n{"objects": [`), undefined);
  });

  test('refuses a clipboard whose fields are of the wrong kind or out of reach', () => {
    const good: MapClipboard = { objects: [{ template: 'A', dx: 0, dy: 0, z: 0, angle: 0, flags: 0, properties: [] }], areas: [], links: [] };
    const damaged = (change: (value: Record<string, unknown>) => void) => {
      const value = JSON.parse(JSON.stringify(good)) as Record<string, unknown>;

      change(value);
      return `${CLIPBOARD_HEADER}\n${JSON.stringify(value)}`;
    };

    assert.ok(parseClipboard(formatClipboard(good)));
    assert.strictEqual(parseClipboard(damaged((value) => ((value.objects as Record<string, unknown>[])[0].dx = 'far'))), undefined);
    assert.strictEqual(parseClipboard(damaged((value) => ((value.objects as Record<string, unknown>[])[0].template = ''))), undefined);
    assert.strictEqual(
      parseClipboard(damaged((value) => ((value.objects as Record<string, unknown>[])[0].properties = [{ key: 'k', value: { type: 'int', value: 1.5 } }]))),
      undefined,
    );
    assert.strictEqual(parseClipboard(damaged((value) => (value.links = [{ from: 0, to: 4 }]))), undefined);
    assert.strictEqual(parseClipboard(damaged((value) => (value.objects = []))), undefined);
    assert.strictEqual(parseClipboard(`${CLIPBOARD_HEADER}\n${'['.repeat(100000)}`), undefined);
  });

  test('turns a paste about its middle', () => {
    assert.deepStrictEqual(placeClipboardPoint([10, 0], [100, 100], Math.PI / 2), [100, 110]);
    assert.deepStrictEqual(placeClipboardPoint([10, 0], [100, 100], 0), [110, 100]);
  });

  test('pastes at a point with fresh ids, suffixed names and the links between pasted waypoints joined', () => {
    const clipboard = copyToClipboard(objects, areas, links, [0, 1, 2], [0])!;
    const batch = buildPasteBatch(clipboard, { objects, triggerAreas: areas }, [500, 500], 0, EXTENT);

    assert.ok(!('notice' in batch));
    assert.strictEqual(batch.label, 'Paste 3 objects and 1 area');
    assert.strictEqual(batch.count, 3);

    const [fighter, first, second, gate, link] = batch.edits as Extract<MapEdit, { kind: 'objectAdd' | 'areaAdd' | 'waypointLink' }>[];

    assert.ok(fighter.kind === 'objectAdd' && first.kind === 'objectAdd' && second.kind === 'objectAdd');
    assert.deepStrictEqual([fighter.x, fighter.y, fighter.z, fighter.angle], [480, 500, 3, 1]);
    assert.strictEqual(read(fighter.properties!, 'objectName'), 'Guard 2');
    assert.strictEqual(read(fighter.properties!, 'uniqueID'), 'GondorFighter 5');
    assert.strictEqual(read(fighter.properties!, 'objectPrototypeScale'), 0.8);
    assert.strictEqual(read(first.properties!, 'waypointName'), 'Path 3');
    assert.strictEqual(read(second.properties!, 'waypointName'), 'Path 4');
    assert.deepStrictEqual([read(first.properties!, 'waypointID'), read(second.properties!, 'waypointID')], [8, 9]);
    assert.ok(gate.kind === 'areaAdd');
    assert.strictEqual(gate.name, 'Gate 2');
    assert.deepStrictEqual(gate.points[0], [480, 480]);
    assert.deepStrictEqual(link, { kind: 'waypointLink', from: 8, to: 9, present: true });
  });

  test('keeps names a map does not have yet, as a paste into another map does', () => {
    const clipboard = copyToClipboard(objects, areas, links, [0, 1], [0])!;
    const batch = buildPasteBatch(clipboard, { objects: [], triggerAreas: [] }, [0, 0], 0, EXTENT);

    assert.ok(!('notice' in batch));
    assert.strictEqual(read((batch.edits[0] as Extract<MapEdit, { kind: 'objectAdd' }>).properties!, 'objectName'), 'Guard');
    assert.strictEqual((batch.edits[2] as Extract<MapEdit, { kind: 'areaAdd' }>).name, 'Gate');
  });

  test("an owner the map lacks a team for becomes neutral on paste, and the paste says so", () => {
    const owned = (index: number, owner: string) => object(index, { properties: [string('originalOwner', owner)] });
    const source = [owned(0, 'Player_1/teamPlayer_1'), owned(1, 'PlyrCreeps/teamPlyrCreeps'), owned(2, '/team'), owned(3, 'Player_2')];
    const clipboard = copyToClipboard(source, [], [], [0, 1, 2, 3], [])!;
    const target = {
      objects: [],
      triggerAreas: [],
      sides: [[string('playerName', 'Player_1')]],
      teams: [[string('teamName', 'teamPlayer_1')]],
    };
    const batch = buildPasteBatch(clipboard, target, [0, 0], 0, EXTENT);

    assert.ok(!('notice' in batch));
    assert.deepStrictEqual(
      batch.edits.map((each) => read((each as Extract<MapEdit, { kind: 'objectAdd' }>).properties!, 'originalOwner')),
      ['Player_1/teamPlayer_1', '/team', '/team', '/team'],
    );
    assert.strictEqual(batch.note, '2 pasted objects belonged to a team this map lacks, so they are neutral');
  });

  test('refuses a paste that lands partly off the map', () => {
    const clipboard = copyToClipboard(objects, areas, links, [0, 3], [])!;

    assert.deepStrictEqual(buildPasteBatch(clipboard, { objects, triggerAreas: areas }, [990, 0], 0, EXTENT), { notice: PASTE_OFF_MAP });
  });

  test('pastes into a real map as one batch, the links joining the new waypoints', () => {
    const map = parseMap(buildMap());
    const source = [waypoint(0, 1, 'A', 0, 0), waypoint(1, 2, 'B', 50, 0)];
    const clipboard = copyToClipboard(source, [], [{ from: 1, to: 2 }], [0, 1], [])!;
    const page = toPageMap(map);
    const batch = buildPasteBatch(clipboard, page, [100, 100], 0, EXTENT);

    assert.ok(!('notice' in batch));

    const pasted = applyMapEdit(map, { kind: 'batch', label: batch.label, edits: batch.edits });
    const added = pasted.objects.slice(map.objects.length);
    const ids = added.map((each) => read(each.properties.entries, 'waypointID') as number);

    assert.strictEqual(added.length, 2);
    assert.deepStrictEqual(added.map((each) => [each.x, each.y]), [
      [75, 100],
      [125, 100],
    ]);
    assert.ok(pasted.waypointLinks.some((each) => each.from === ids[0] && each.to === ids[1]));
  });
});

suite('Replace template and select by', () => {
  const objects = [
    object(0, { template: 'GondorFighter', x: 10, y: 10 }),
    object(1, { template: 'gondorfighter', x: 500, y: 500 }),
    object(2, { template: 'GondorArcher', x: 20, y: 20 }),
    object(3, { template: 'GondorFighter', flags: 2 }),
  ];

  test('lists a template by name without regard to case, never a road point', () => {
    assert.deepStrictEqual(listOfTemplate(objects, ' GONDORFIGHTER '), [0, 1]);
  });

  test('replaces only the objects of the template among those given, as one undo step', () => {
    const all = buildTemplateReplace(objects, listOfTemplate(objects, 'GondorFighter'), 'GondorFighter', 'RohanFarmer');

    assert.deepStrictEqual(all.edits, [
      { kind: 'object', index: 0, template: 'RohanFarmer' },
      { kind: 'object', index: 1, template: 'RohanFarmer' },
    ]);
    assert.strictEqual(all.label, 'Replace GondorFighter with RohanFarmer on 2 objects');

    const selected = buildTemplateReplace(objects, [1, 2], 'GondorFighter', 'RohanFarmer');

    assert.deepStrictEqual(selected.edits, [{ kind: 'object', index: 1, template: 'RohanFarmer' }]);
  });

  test('selects similar objects, leaving out what cannot be picked', () => {
    assert.deepStrictEqual(listSimilar(objects, [0], () => true), [0, 1]);
    assert.deepStrictEqual(listSimilar(objects, [0], (index) => index !== 1), [0]);
  });

  test('selects the objects inside a trigger area', () => {
    const areas = [area('Camp', 0, [[0, 0], [100, 0], [100, 100], [0, 100]])];

    assert.deepStrictEqual(listInAreas(objects, areas, [0], () => true), [0, 2]);
    assert.deepStrictEqual(listInAreas(objects, areas, [], () => true), []);
  });
});

suite('Hide and lock', () => {
  const objects = [
    object(0, { properties: [string('uniqueID', 'GondorFighter 1')] }),
    waypoint(1, 4, 'Path', 0, 0),
    object(2, { flags: 2, template: 'Road' }),
    object(3, { template: 'Tree', x: 5, y: 6 }),
  ];
  const areas = [area('Gate', 9, [])];

  test('keys an object by its waypoint id, else its unique id, else its template and place', () => {
    assert.deepStrictEqual(objects.map(getObjectKey), ['object:GondorFighter 1', 'waypoint:4', 'place:Road@0,0', 'place:Tree@5,6']);
  });

  test('hides and locks a kind as a whole', () => {
    const state = createHideLockState();

    state.hiddenKinds.add('waypoints');
    state.lockedKinds.add('roads');
    state.lockedKinds.add('areas');

    const index = indexHideLock(state, { objects, triggerAreas: areas });

    assert.deepStrictEqual([...index.hiddenObjects], [1]);
    assert.deepStrictEqual([...index.lockedObjects], [2]);
    assert.ok(!isObjectPickable(index, 1) && !isObjectPickable(index, 2) && isObjectPickable(index, 0));
    assert.ok(!isAreaPickable(index, 0));
  });

  test('keeps a thing hidden one by one after a delete moves its index', () => {
    const state = createHideLockState();

    assert.strictEqual(addThings(state.hiddenThings, { objects, triggerAreas: areas }, [0], [0]), 2);

    const after = [object(0, { template: 'Other' }), { ...objects[0], index: 1 }];
    const index = indexHideLock(state, { objects: after, triggerAreas: areas });

    assert.deepStrictEqual([...index.hiddenObjects], [1]);
    assert.deepStrictEqual([...index.hiddenAreas], [0]);
  });
});

suite('Measure and grid', () => {
  test('measures the plan distance, the height between the ends and the slope', () => {
    const result = measure([0, 0], [30, 40], (x) => x);

    assert.strictEqual(result.distance, 50);
    assert.strictEqual(result.rise, 30);
    assert.ok(Math.abs(result.length - Math.hypot(50, 30)) < 1e-9);
    assert.ok(Math.abs(result.slope - (Math.atan2(30, 50) * 180) / Math.PI) < 1e-9);
    assert.strictEqual(formatMeasurement(measure([0, 0], [10, 0], (x) => -x)), '10.0 · height −10.0 · 45.0°');
    assert.strictEqual(measure([5, 5], [5, 5], () => 0).slope, 0);
  });

  test('coarsens the grid until its lines stand far enough apart', () => {
    assert.strictEqual(getGridStep(10, 2), 10);
    assert.strictEqual(getGridStep(10, 0.5), 50);
    assert.strictEqual(getGridStep(10, 0.05), 500);
    assert.strictEqual(getGridStep(10, 0), 10);
  });

  test('lists lines on multiples of the step, and never more than the cap', () => {
    const lines = listGridLines([-15, -15, 25, 5], 10);

    assert.deepStrictEqual(
      lines.map(([from, to]) => (from[0] === to[0] ? `x${from[0]}` : `y${from[1]}`)),
      ['x-10', 'x0', 'x10', 'x20', 'y-10', 'y0'],
    );
    assert.ok(listGridLines([0, 0, 100000, 100000], 1).length <= 2 * (MAX_GRID_LINES + 1));
  });

  test('G and M work the aids, Shift leaves them to the 3D view, Q and E turn a paste', () => {
    const key = (code: string, fields: Partial<EditAidKey> = {}): EditAidKey => ({
      code,
      key: code.replace('Key', '').toLowerCase(),
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      repeat: false,
      ...fields,
    });

    assert.deepStrictEqual(getEditAidKeyAction(key('KeyG'), false, false), { kind: 'grid' });
    assert.deepStrictEqual(getEditAidKeyAction(key('KeyM'), false, false), { kind: 'measure' });
    assert.strictEqual(getEditAidKeyAction(key('KeyG', { shiftKey: true }), false, false), undefined);
    assert.strictEqual(getEditAidKeyAction(key('KeyQ'), false, false), undefined);
    assert.deepStrictEqual(getEditAidKeyAction(key('KeyQ'), true, false), { kind: 'turnPaste', turn: PASTE_TURN });
    assert.deepStrictEqual(getEditAidKeyAction(key('Escape', { key: 'Escape' }), false, true), { kind: 'stop' });
    assert.strictEqual(getEditAidKeyAction(key('Escape', { key: 'Escape' }), false, false), undefined);
    assert.strictEqual(getEditAidKeyAction(key('KeyC', { ctrlKey: true }), false, false), undefined);
  });
});
