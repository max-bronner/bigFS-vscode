import * as assert from 'assert';
import { applyMapEdit } from '../../formats/map/mapEdit';
import type { MapEdit } from '../../formats/map/mapEdit';
import { parseMap } from '../../formats/map/mapFile';
import { cyclePick, intersectPickBox, pickBoxes, pickMarkers, stackPicks } from '../../game/terrain/objectPick';
import { buildPlacementTransform } from '../../game/terrain/objectPlacement';
import { getOwnerColour, splitOwner } from '../../webview/map/mapModel';
import { listObjectCandidates, selectInBox, toObjectId } from '../../webview/map/mapSelection';
import type { DictEntryView, ObjectView } from '../../webview/map/protocol';
import { buildKeyBatch, get2dSelectKeyAction, getSelectKeyAction } from '../../webview/map/selectKeys';
import type { SelectKey } from '../../webview/map/selectKeys';
import {
  NEUTRAL_OWNER,
  buildAddFromPlayground,
  buildDuplicateBatch,
  buildFieldBatch,
  buildMoveBatch,
  buildPlaceEdit,
  buildTemplateSwap,
  buildTurnBatch,
  getDefaultOwner,
  listMovable,
  pickTeamName,
  snapDelta,
  summarizeObjects,
} from '../../webview/map/selectionEdits';
import { formatTurn, getRotationRing, wrapTurn } from '../../webview/map/selectionShapes';
import { getHalo } from '../../webview/map/selectionPaint';
import { buildMap } from './mapSynth';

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

const string = (key: string, value: string): DictEntryView => ({ key, value: { type: 'string', value } });

const UNIT = { min: [-1, -1, -1], max: [1, 1, 1] } as const;

const ALONG_X = { origin: [100, 0, 0] as [number, number, number], direction: [-1, 0, 0] as [number, number, number] };

const at = (x: number, y = 0, z = 0) => buildPlacementTransform([x, y, z], [1, 0, 0], [0, 0, 1]);

const key = (pressed: string, modifiers: Partial<SelectKey> = {}): SelectKey => ({
  key: pressed,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...modifiers,
});

suite('Map select tool', () => {
  suite('picking', () => {
    test('a ray hits the nearer of two boxes first, the one behind it after', () => {
      const boxes = [
        { id: 1, transform: at(10), bounds: UNIT },
        { id: 2, transform: at(50), bounds: UNIT },
      ];

      assert.deepStrictEqual(pickBoxes(ALONG_X, boxes), [2, 1]);
      assert.strictEqual(intersectPickBox(ALONG_X, at(50), UNIT), 49);
    });

    test('a turned and scaled box is hit where its transform carries it, and missed where the axis-aligned one would be', () => {
      const bounds = { min: [-10, -1, -1], max: [10, 1, 1] } as const;
      const turned = buildPlacementTransform([0, 0, 0], [0, 1, 0], [0, 0, 1], 2);
      const down = (x: number, y: number) => ({ origin: [x, y, 50] as [number, number, number], direction: [0, 0, -1] as [number, number, number] });

      assert.strictEqual(intersectPickBox(down(0, 15), turned, bounds), 48);
      assert.strictEqual(intersectPickBox(down(15, 0), turned, bounds), undefined);
      assert.strictEqual(intersectPickBox(down(3, 0), turned, bounds), undefined);
      assert.ok(intersectPickBox(down(1.5, 0), turned, bounds) !== undefined);
    });

    test('a box the eye stands inside, as a sky dome, takes no click', () => {
      const dome = { id: 9, transform: at(100), bounds: { min: [-500, -500, -500], max: [500, 500, 500] } as const };

      assert.deepStrictEqual(pickBoxes(ALONG_X, [dome, { id: 1, transform: at(10), bounds: UNIT }]), [1]);
    });

    test('a marker is picked by its pole on screen, the nearest first, within the radius', () => {
      const markers = [
        { id: 1, at: [100, 100] as [number, number], top: [100, 60] as [number, number] },
        { id: 2, at: [110, 100] as [number, number], top: [110, 60] as [number, number] },
        { id: 3, at: undefined },
      ];

      assert.deepStrictEqual(pickMarkers([107, 80], markers, 8), [2, 1]);
      assert.deepStrictEqual(pickMarkers([130, 80], markers, 8), []);
    });

    test('models come before markers, and Alt+click steps through the stack and round again', () => {
      const stack = stackPicks([4, 2], [7, 4]);

      assert.deepStrictEqual(stack, [4, 2, 7]);
      assert.strictEqual(cyclePick(stack, undefined), 4);
      assert.strictEqual(cyclePick(stack, { stack, picked: 4 }), 2);
      assert.strictEqual(cyclePick(stack, { stack, picked: 7 }), 4);
      assert.strictEqual(cyclePick([5], { stack, picked: 2 }), 5, 'a new stack starts at its top');
    });
  });

  test('a box holds the objects whose feet it covers, never those of a hidden layer or a road point', () => {
    const objects = [
      object(0, { x: 10 }),
      object(1, { x: 20, template: '*Waypoints/Waypoint', properties: [{ key: 'waypointID', value: { type: 'int', value: 1 } }] }),
      object(2, { x: 30, flags: 2 }),
      object(3, { x: 500 }),
    ];
    const project = (each: ObjectView) => [each.x, each.y] as const;
    const box = [0, -5, 100, 5] as const;
    const shown = { objects: true, waypoints: true, starts: true };

    assert.deepStrictEqual(selectInBox(listObjectCandidates(objects, shown, project), box), [toObjectId(0), toObjectId(1)]);
    assert.deepStrictEqual(selectInBox(listObjectCandidates(objects, { ...shown, waypoints: false }, project), box), [toObjectId(0)]);
    assert.deepStrictEqual(selectInBox(listObjectCandidates(objects, { ...shown, objects: false }, project), box), [toObjectId(1)]);
  });

  suite('moving', () => {
    const objects = [object(0, { x: 12, y: 3, z: 2 }), object(1, { x: 20, y: 8 }), object(2, { x: 40, flags: 4 })];

    test('Snap puts the pressed object on the grid and moves the rest by as much, as one batch', () => {
      const delta = snapDelta([12, 3], [9, 4], 10);
      const batch = buildMoveBatch(objects, [0, 1], delta, { followGround: true });

      assert.deepStrictEqual(delta, [8, 7]);
      assert.strictEqual(batch.label, 'Move 2 objects');
      assert.deepStrictEqual(batch.edits, [
        { kind: 'object', index: 0, x: 20, y: 10 },
        { kind: 'object', index: 1, x: 28, y: 15 },
      ]);
    });

    test('Follow ground keeps the z offset; off, z takes up the ground\'s fall so the height stays', () => {
      const groundHeight = (x: number) => x;
      const follow = buildMoveBatch(objects, [0], [5, 0], { followGround: true, groundHeight });
      const keep = buildMoveBatch(objects, [0], [5, 0], { followGround: false, groundHeight });

      assert.deepStrictEqual(follow.edits, [{ kind: 'object', index: 0, x: 17 }]);
      assert.deepStrictEqual(keep.edits, [{ kind: 'object', index: 0, x: 17, z: -3 }]);
    });

    test('road points stay where they are, since their ends join by position', () => {
      assert.deepStrictEqual(listMovable(objects, [0, 2, 1]), [0, 1]);
      assert.strictEqual(buildMoveBatch(objects, [2], [5, 5], { followGround: true }).edits.length, 0);
    });
  });

  suite('turning', () => {
    test('a group turns about its centre, each object also turning by as much', () => {
      const objects = [object(0, { x: 0, y: 0 }), object(1, { x: 10, y: 0, angle: 0.5 })];
      const batch = buildTurnBatch(objects, [0, 1], Math.PI / 2);

      assert.strictEqual(batch.label, 'Turn 2 objects');
      assert.deepStrictEqual(
        batch.edits.map((edit) => edit.kind === 'object' && [edit.x, edit.y, Math.round((edit.angle ?? 0) * 1000) / 1000]),
        [
          [5, -5, 1.571],
          [5, 5, 2.071],
        ],
      );
    });

    test('one object turns where it stands', () => {
      const batch = buildTurnBatch([object(0, { x: 7, y: 9 })], [0], 1);

      assert.deepStrictEqual(batch.edits, [{ kind: 'object', index: 0, angle: 1 }]);
    });

    test('a dark selection colour stands on a light halo, a bright one on the dark halo', () => {
      assert.match(getHalo('#005FB8'), /255, 255, 255/);
      assert.match(getHalo('#0078D4'), /0, 0, 0/);
      assert.match(getHalo('rgb(243, 133, 24)'), /0, 0, 0/);
      assert.match(getHalo('not a colour'), /0, 0, 0/);
    });

    test('the ring sits at 1.4 times the group\'s reach, and a turn wraps and reads as its label', () => {
      const ring = getRotationRing([
        { x: 0, y: 0, radius: 5 },
        { x: 20, y: 0, radius: 5 },
      ]);

      assert.deepStrictEqual(ring, { centre: [10, 0], radius: 21 });
      assert.strictEqual(Math.round((wrapTurn(Math.PI * 1.5) * 180) / Math.PI), -90);
      assert.strictEqual(formatTurn(Math.PI / 6), '+30°');
      assert.strictEqual(formatTurn(-Math.PI / 12), '-15°');
    });
  });

  suite('keys', () => {
    const objects = [object(0, { x: 10, y: 10, z: 1 }), object(1, { x: 20, y: 10 })];
    const run = (pressed: SelectKey) => {
      const action = getSelectKeyAction(pressed);

      return action && buildKeyBatch(action, objects, [0, 1]);
    };

    test('[ and ] turn by 15 degrees, by 1 with Shift', () => {
      const turned = (pressed: SelectKey) => {
        const batch = run(pressed)!;

        return [batch.label, batch.edits.map((edit) => edit.kind === 'object' && Math.round(((edit.angle ?? 0) * 180) / Math.PI))];
      };

      assert.deepStrictEqual(turned(key('[')), ['Turn 2 objects', [15, 15]]);
      assert.deepStrictEqual(turned(key(']')), ['Turn 2 objects', [-15, -15]]);
      assert.deepStrictEqual(turned(key('{', { shiftKey: true })), ['Turn 2 objects', [1, 1]]);
    });

    test('[ and ] typed with AltGr turn as they do without it; plain Alt still leaves them', () => {
      const altGraph = { ctrlKey: true, altKey: true, getModifierState: (name: string) => name === 'AltGraph' };

      assert.deepStrictEqual(run(key('[', altGraph)), run(key('[')));
      assert.deepStrictEqual(run(key(']', { ctrlKey: true, altKey: true })), run(key(']')));
      assert.deepStrictEqual(run(key('[', { altKey: true, getModifierState: (name: string) => name === 'AltGraph' })), run(key('[')));
      assert.strictEqual(getSelectKeyAction(key('[', { altKey: true })), undefined);
      assert.strictEqual(getSelectKeyAction(key('ArrowUp', altGraph)), undefined);
      assert.strictEqual(getSelectKeyAction(key('.', altGraph)), undefined);
    });

    test("[ and ] give the 2D map the 3D view's batch: the group turns about its centre and road points stay", () => {
      const group = [object(0, { x: 0, y: 0 }), object(1, { x: 20, y: 0 }), object(2, { x: 50, y: 50, flags: 0x02 })];
      const in2d = (pressed: SelectKey) => buildKeyBatch(get2dSelectKeyAction(pressed)!, group, [0, 1, 2]);
      const in3d = (pressed: SelectKey) => buildKeyBatch(getSelectKeyAction(pressed)!, group, [0, 1, 2]);

      for (const pressed of [key('['), key(']'), key('{', { shiftKey: true }), key('[', { ctrlKey: true, altKey: true })]) {
        assert.deepStrictEqual(in2d(pressed), in3d(pressed));
      }

      const turned = in2d(key('['))!;

      assert.strictEqual(turned.label, 'Turn 2 objects');
      assert.deepStrictEqual(
        turned.edits.map((edit) => edit.kind === 'object' && edit.index),
        [0, 1],
      );
      const first = turned.edits[0] as Extract<MapEdit, { kind: 'object' }>;

      assert.ok(first.x !== undefined && first.y !== undefined && first.y < 0);
      assert.strictEqual(get2dSelectKeyAction(key('Delete')), undefined);
      assert.strictEqual(get2dSelectKeyAction(key('.')), undefined);
    });

    test('Ctrl+arrows nudge by 1, by 10 with Shift; arrows alone are the camera\'s', () => {
      assert.deepStrictEqual(run(key('ArrowUp', { ctrlKey: true })), {
        label: 'Move 2 objects',
        edits: [
          { kind: 'object', index: 0, y: 11 },
          { kind: 'object', index: 1, y: 11 },
        ],
      });
      assert.deepStrictEqual(run(key('ArrowLeft', { ctrlKey: true, shiftKey: true }))!.edits[0], { kind: 'object', index: 0, x: 0 });
      assert.strictEqual(getSelectKeyAction(key('ArrowUp')), undefined);
    });

    test('PageUp and PageDown raise and lower the z offset by 1, by 10 with Shift', () => {
      assert.deepStrictEqual(run(key('PageUp')), {
        label: 'Raise 2 objects',
        edits: [
          { kind: 'object', index: 0, z: 2 },
          { kind: 'object', index: 1, z: 1 },
        ],
      });
      assert.strictEqual(run(key('PageDown', { shiftKey: true }))!.label, 'Lower 2 objects');
      assert.deepStrictEqual(run(key('PageDown', { shiftKey: true }))!.edits[0], { kind: 'object', index: 0, z: -9 });
    });

    test('Delete, Insert and . ask the page; Insert duplicates', () => {
      assert.deepStrictEqual(getSelectKeyAction(key('Delete')), { kind: 'delete' });
      assert.deepStrictEqual(getSelectKeyAction(key('.')), { kind: 'frame' });
      assert.strictEqual(run(key('Insert'))!.label, 'Duplicate 2 objects');
      assert.strictEqual(getSelectKeyAction(key('[', { altKey: true })), undefined);
    });
  });

  test('a duplicate lands 10, 10 away after every object, keeping flags and fields but taking fresh names and ids', () => {
    const map = parseMap(buildMap());
    const views: ObjectView[] = map.objects.map((each) => ({
      index: each.index,
      x: each.x,
      y: each.y,
      z: each.z,
      angle: each.angle,
      flags: each.flags,
      template: each.template,
      properties: each.properties.entries.map(({ key: name, value }) => ({ key: name, value })),
    }));

    views[0].flags = 0x100;

    const batch = buildDuplicateBatch(views, [0]);

    assert.strictEqual(batch.label, 'Duplicate object');
    assert.strictEqual(batch.count, 1);

    const after = applyMapEdit(map, { ...batch.edits[0], label: batch.label } as MapEdit);
    const copy = after.objects[map.objects.length];

    assert.strictEqual(after.objects.length, map.objects.length + 1, 'the copy is the next index, which the page selects');
    assert.deepStrictEqual([copy.template, copy.x, copy.y, copy.flags], ['GondorFarm', 20, 15, 0x100]);

    const read = (name: string) => copy.properties.entries.find((entry) => entry.key === name)?.value.value;

    assert.strictEqual(read('objectName'), 'obj10 2', 'a name scripts use is made unique');
    assert.strictEqual(read('uniqueID'), 'GondorFarm 1');
  });

  suite('placing', () => {
    test('a placed object carries flags 0 and the properties every shipped object starts with', () => {
      const edit = buildPlaceEdit({ template: 'GondorFighter', x: 10.123, y: 20, angle: 1 }, NEUTRAL_OWNER, 7);

      assert.strictEqual(edit.kind, 'objectAdd');
      assert.ok(edit.kind === 'objectAdd');
      assert.strictEqual(edit.flags, 0);
      assert.strictEqual(edit.x, 10.12);
      assert.deepStrictEqual(
        edit.properties!.filter((entry) => ['originalOwner', 'uniqueID', 'objectInitialHealth'].includes(entry.key)).map((entry) => entry.value.value),
        [100, '/team', 'GondorFighter 7'],
      );
    });

    test('the map writes the flags an addition gives, and refuses flags that are no 32-bit whole number', () => {
      const map = parseMap(buildMap());
      const added = applyMapEdit(map, { kind: 'objectAdd', template: 'A', x: 1, y: 1, flags: 0x100 });

      assert.strictEqual(added.objects[added.objects.length - 1].flags, 0x100);
      assert.strictEqual(applyMapEdit(map, { kind: 'objectAdd', template: 'A', x: 1, y: 1 }).objects[2].flags, 0);
      assert.throws(() => applyMapEdit(map, { kind: 'objectAdd', template: 'A', x: 1, y: 1, flags: 0.5 }), /32-bit/);
    });
  });

  suite('Add to map', () => {
    const sides = [
      [string('playerName', '')],
      [string('playerName', 'Player_1'), { key: 'playerColor', value: { type: 'int', value: 0xff3366cc | 0 } }],
    ] as DictEntryView[][];
    const teams = [
      [string('teamName', 'team'), string('teamOwner', '')],
      [string('teamName', 'teamPlayer_1'), string('teamOwner', 'Player_1')],
    ];

    test('the owner is the player whose house colour is the playground\'s, else neutral', () => {
      assert.strictEqual(getDefaultOwner(sides, teams, [0x33 / 255, 0x66 / 255, 0xcc / 255]), 'Player_1/teamPlayer_1');
      assert.strictEqual(getDefaultOwner(sides, teams, [1, 0, 0]), NEUTRAL_OWNER);
      assert.strictEqual(getDefaultOwner(sides, teams, null), NEUTRAL_OWNER);
    });

    test('the objects come as one batch, each with the owner and a unique id', () => {
      const batch = buildAddFromPlayground(
        [object(0, { properties: [string('uniqueID', 'GondorFighter 41')] })],
        [
          { template: 'GondorFighter', x: 1, y: 2, angle: 0 },
          { template: 'GondorArcher', x: 3, y: 4, angle: 1 },
        ],
        'Player_1/teamPlayer_1',
      );

      assert.strictEqual(batch.label, 'Add 2 objects from the playground');
      assert.strictEqual(batch.count, 2);
      assert.deepStrictEqual(
        batch.edits.map((edit) =>
          edit.kind === 'objectAdd' ? edit.properties!.filter((entry) => ['originalOwner', 'uniqueID'].includes(entry.key)).map((entry) => entry.value.value) : [],
        ),
        [
          ['Player_1/teamPlayer_1', 'GondorFighter 42'],
          ['Player_1/teamPlayer_1', 'GondorArcher 43'],
        ],
      );
    });

    test('an owner reads as player and team, and its colour comes through the team', () => {
      assert.deepStrictEqual(splitOwner('Player_1/teamPlayer_1'), { player: 'Player_1', team: 'teamPlayer_1' });
      assert.deepStrictEqual(splitOwner('/team'), { player: '', team: 'team' });
      assert.deepStrictEqual(getOwnerColour(object(0, { properties: [string('originalOwner', 'Player_1/teamPlayer_1')] }), sides, teams), [
        0x33 / 255,
        0x66 / 255,
        0xcc / 255,
      ]);
      assert.strictEqual(pickTeamName(teams, 'Player_1'), 'teamPlayer_1_1');
    });
  });

  suite('inspector', () => {
    test('what the objects share shows, what differs is mixed, and a property shows only when all hold it', () => {
      const summary = summarizeObjects([
        object(0, { template: 'A', z: 1, properties: [string('originalOwner', 'P/t'), string('objectName', 'x')] }),
        object(1, { template: 'B', z: 1, properties: [string('originalOwner', 'P/t')] }),
      ]);

      assert.deepStrictEqual(summary.template, { kind: 'mixed' });
      assert.deepStrictEqual(summary.z, { kind: 'same', value: 1 });
      assert.deepStrictEqual(summary.owner, { kind: 'same', value: 'P/t' });
      assert.deepStrictEqual(
        summary.properties.map((entry) => entry.key),
        ['originalOwner'],
      );
    });

    test('a template swap changes only the template, so position, angle, owner and properties stay', () => {
      const map = parseMap(buildMap());
      const views = map.objects.map((each) => object(each.index, { template: each.template, x: each.x }));
      const batch = buildTemplateSwap(views, [0, 1], 'GondorArcher');

      assert.strictEqual(batch.label, 'Change template of 2 objects to GondorArcher');

      const after = applyMapEdit(map, { kind: 'batch', label: batch.label, edits: batch.edits });

      after.objects.forEach((each, index) => {
        const before = map.objects[index];

        assert.strictEqual(each.template, 'GondorArcher');
        assert.deepStrictEqual([each.x, each.y, each.z, each.angle, each.flags], [before.x, before.y, before.z, before.angle, before.flags]);
        assert.deepStrictEqual(each.properties.entries, before.properties.entries);
      });
    });

    test('a field typed for several objects is one batch named for all of them', () => {
      const batch = buildFieldBatch([object(0), object(1)], [0, 1], 'angle', 90);

      assert.strictEqual(batch.label, 'Set angle of 2 objects');
      assert.deepStrictEqual(
        batch.edits.map((edit) => edit.kind === 'object' && edit.angle),
        [Math.PI / 2, Math.PI / 2],
      );
    });

    test('a typed angle wraps into minus to plus 180 degrees, however many turns it holds', () => {
      const angleOf = (degrees: number) => {
        const edit = buildFieldBatch([object(0)], [0], 'angle', degrees).edits[0];

        return edit.kind === 'object' ? edit.angle! : NaN;
      };

      assert.strictEqual(Math.round((angleOf(270) * 180) / Math.PI), -90);
      assert.strictEqual(Math.round((angleOf(-450) * 180) / Math.PI), -90);
      assert.strictEqual(angleOf(180), Math.PI);
      assert.ok(Math.abs(angleOf(1e20)) <= Math.PI);
    });
  });

  test('a team is added to the Teams chunk under a player of the map, and a taken name or unknown player is refused', () => {
    const map = parseMap(buildMap());
    const after = applyMapEdit(map, { kind: 'teamAdd', name: 'teamGondor_1', owner: 'Gondor' });

    assert.strictEqual(after.teams.length, 2);
    assert.deepStrictEqual(
      after.teams[1].entries.map((entry) => [entry.key, entry.value.value]),
      [
        ['teamName', 'teamGondor_1'],
        ['teamOwner', 'Gondor'],
        ['teamIsSingleton', false],
      ],
    );
    assert.deepStrictEqual(after.objects.length, map.objects.length);
    assert.throws(() => applyMapEdit(map, { kind: 'teamAdd', name: 'teamGondor', owner: 'Gondor' }), /already/);
    assert.throws(() => applyMapEdit(map, { kind: 'teamAdd', name: 'x', owner: 'Mordor' }), /No player/);
  });
});
