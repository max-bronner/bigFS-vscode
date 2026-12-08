import * as assert from 'assert';
import { createRandom } from '../../game/objects/animalWander';
import type { ScriptTreeNode } from '../../webview/shared/scriptTreeText';
import { planScriptMoves, readPathWaypoints } from '../../webview/map/livingScripts';
import type { DictEntryView, ObjectView } from '../../webview/map/protocol';

const text = (key: string, value: string): DictEntryView => ({ key, value: { type: 'string', value } });

const place = (index: number, template: string, x: number, y: number, properties: DictEntryView[] = []): ObjectView => ({
  index,
  x,
  y,
  z: 0,
  angle: 0,
  flags: 0,
  template,
  properties,
});

const waypoint = (index: number, id: number, name: string, x: number, y: number, label?: string): ObjectView =>
  place(index, '*Waypoints/Waypoint', x, y, [
    text('waypointName', name),
    { key: 'waypointID', value: { type: 'int', value: id } },
    ...(label ? [text('waypointPathLabel1', label)] : []),
  ]);

const call = (name: string, ...parameters: string[]) => ({ name, parameters });

const script = (actions: ReturnType<typeof call>[], conditions = [[call('CONDITION_TRUE')]], active = true): ScriptTreeNode => ({
  kind: 'script',
  name: 'Test script',
  comment: '',
  active,
  activeAt: 0,
  oneShot: true,
  difficulties: [],
  subroutine: false,
  conditions,
  actions,
  actionsFalse: [],
});

const OBJECTS: ObjectView[] = [
  place(0, 'TestDeer', 100, 100, [text('objectName', 'Doe'), text('originalOwner', 'PlyrCivilian/teamTestHerd')]),
  place(1, 'TestDeer', 140, 100, [text('originalOwner', 'PlyrCivilian/teamTestHerd')]),
  place(2, 'TestSoldier', 0, 0, [text('objectName', 'Guard')]),
  waypoint(3, 1, 'Meadow', 1000, 1000),
  waypoint(4, 2, 'Trail A', 300, 100, 'Trail'),
  waypoint(5, 3, 'Trail B', 600, 100),
];
const LINKS = [{ from: 2, to: 3 }];
const LIVING = new Set([0, 1]);

suite('Living map scripts', () => {
  test('the waypoints read into a path graph, linked by id and labelled', () => {
    const graph = readPathWaypoints(OBJECTS, LINKS);

    assert.deepStrictEqual(graph, [
      { x: 1000, y: 1000, labels: [], links: [] },
      { x: 300, y: 100, labels: ['Trail'], links: [2] },
      { x: 600, y: 100, labels: [], links: [] },
    ]);
  });

  test('a named critter follows a path from its nearest labelled waypoint', () => {
    const moves = planScriptMoves([[script([call('NAMED_FOLLOW_WAYPOINTS', 'Doe', 'Trail')])]], OBJECTS, LINKS, LIVING, createRandom(1));

    assert.deepStrictEqual(moves.orders.get(0), {
      kind: 'walk',
      goals: [
        { x: 300, y: 100 },
        { x: 600, y: 100 },
      ],
    });
    assert.strictEqual(moves.orders.has(1), false);
  });

  test('a team moved to a waypoint keeps its shape about its middle; a stop and a teleport are carried too', () => {
    const moves = planScriptMoves([[script([call('MOVE_TEAM_TO', 'teamTestHerd', 'Meadow')])]], OBJECTS, LINKS, LIVING, createRandom(1));

    assert.deepStrictEqual(moves.orders.get(0), { kind: 'walk', goals: [{ x: 980, y: 1000 }] });
    assert.deepStrictEqual(moves.orders.get(1), { kind: 'walk', goals: [{ x: 1020, y: 1000 }] });

    const later = planScriptMoves(
      [[script([call('UNIT_TELEPORT_TO_WAYPOINT', 'Doe', 'Meadow'), call('TEAM_STOP', 'teamTestHerd')])]],
      OBJECTS,
      LINKS,
      LIVING,
      createRandom(1),
    );

    assert.deepStrictEqual(later.orders.get(0), { kind: 'stop' }, 'the later order wins');
    assert.deepStrictEqual(later.orders.get(1), { kind: 'stop' });
  });

  test('what a script asks of a critter and is not run is counted, and so is a condition a mover waits on', () => {
    const moves = planScriptMoves(
      [
        [
          script([call('NAMED_HUNT', 'Doe'), call('MOVE_NAMED_UNIT_TO', 'Guard', 'Meadow')]),
          script([call('MOVE_NAMED_UNIT_TO', 'Doe', 'Meadow')], [[call('NAMED_INSIDE_AREA', 'Doe', 'Somewhere')]]),
          script([call('MOVE_NAMED_UNIT_TO', 'Doe', 'Meadow')], [[call('CONDITION_TRUE')]], false),
        ],
      ],
      OBJECTS,
      LINKS,
      LIVING,
      createRandom(1),
    );

    assert.strictEqual(moves.orders.size, 0, 'a soldier is no critter; a waiting or inactive script runs nothing');
    assert.deepStrictEqual(Object.fromEntries(moves.unsupported), { NAMED_HUNT: 1, 'condition NAMED_INSIDE_AREA': 1 });
  });

  test('an inactive group holds back its scripts', () => {
    const group: ScriptTreeNode = {
      kind: 'group',
      name: 'Test group',
      active: false,
      activeAt: 0,
      subroutine: false,
      children: [script([call('MOVE_NAMED_UNIT_TO', 'Doe', 'Meadow')])],
    };

    assert.strictEqual(planScriptMoves([[group]], OBJECTS, LINKS, LIVING, createRandom(1)).orders.size, 0);
  });
});
