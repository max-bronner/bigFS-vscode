import * as assert from 'assert';
import type * as vscode from 'vscode';
import { parseMap, type MapFile } from '../../formats/map/mapFile';
import { findScriptReferences, listScriptCalls } from '../../formats/map/mapScriptRefs';
import type { SnapshotDocument } from '../../platform/webview/snapshotEditor';
import type { MapView } from '../../webview/map/protocol';
import { buildRenameBatch, checkRename, countNamingScripts, countNamingTeams } from '../../webview/map/renameEdits';
import { buildScriptedMap, text } from './mapScriptSynth';
import { requireWithVscode } from './requireWithVscode';

const { recordMapEdit } = requireWithVscode(
  {},
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  () => require('../../features/map/recordMapEdit') as typeof import('../../features/map/recordMapEdit'),
);

const TEAM = 3;
const WAYPOINT = 7;
const AREA = 9;

const buildMap = (): MapFile =>
  parseMap(
    buildScriptedMap({
      waypoints: ['Gate'],
      areas: ['Ford'],
      sides: ['PlayerRohan'],
      teams: [{ name: 'teamRohan', owner: 'PlayerRohan' }],
      slots: [
        [
          { script: 'Cross', conditions: [[{ name: 'TEAM_ENTERED_AREA_PARTIALLY', parameters: [text(TEAM, 'teamRohan'), text(AREA, 'Ford'), text(0, '')] }]] },
          { script: 'Guard', actions: [{ name: 'TEAM_GUARD_AREA', parameters: [text(TEAM, 'teamRohan'), text(AREA, 'Ford')] }] },
          { script: 'March', actions: [{ name: 'MOVE_TEAM_TO', parameters: [text(TEAM, 'teamRohan'), text(WAYPOINT, 'Gate')] }] },
        ],
      ],
    }),
  );

const toView = (map: MapFile): MapView =>
  ({
    triggerAreas: map.triggerAreas.map(({ name, id, points }) => ({ name, id, points })),
    teams: map.teams.map((team) => team.entries.map(({ key, value }) => ({ key, value }))),
    objects: map.objects.map((object) => ({
      index: object.index,
      x: object.x,
      y: object.y,
      z: object.z,
      angle: object.angle,
      flags: object.flags,
      template: object.template,
      properties: object.properties.entries.map(({ key, value }) => ({ key, value })),
    })),
    scriptReferences: findScriptReferences(map),
  }) as MapView;

const createDocument = (map: MapFile): SnapshotDocument<MapFile> => ({
  uri: { path: '/maps/a/a.map' } as vscode.Uri,
  snapshot: map,
  isReadOnly: false,
  views: new Set(),
  dispose: () => undefined,
});

const listTexts = (map: MapFile) => listScriptCalls(map).calls.flatMap((call) => call.parameters.map((parameter) => parameter.text).filter(Boolean));

suite('Map rename guard', () => {
  test('renaming an area in its scripts too is one undo step named for both', () => {
    const document = createDocument(buildMap());
    const labels: string[] = [];
    const view = toView(document.snapshot);

    assert.strictEqual(countNamingScripts(view, { kind: 'area', index: 0 }), 2);

    const batch = buildRenameBatch(view, { kind: 'area', index: 0 }, 'Gate', true)!;

    recordMapEdit({ fire: (event: { label?: string }) => labels.push(event.label ?? '') }, document, batch);
    assert.deepStrictEqual(labels, ['Rename area to Gate in 2 scripts']);
    assert.strictEqual(document.snapshot.triggerAreas[0].name, 'Gate');
    assert.deepStrictEqual(listTexts(document.snapshot), ['teamRohan', 'Gate', 'teamRohan', 'Gate', 'teamRohan', 'Gate']);
  });

  test('Only here renames the area alone and leaves the scripts as they were', () => {
    const map = buildMap();
    const batch = buildRenameBatch(toView(map), { kind: 'area', index: 0 }, 'Crossing', false)!;

    assert.strictEqual(batch.label, 'Rename area to Crossing');
    assert.deepStrictEqual(
      batch.kind === 'batch' && batch.edits.map((edit) => edit.kind),
      ['areaSet'],
    );
    assert.deepStrictEqual(listTexts(map), ['teamRohan', 'Ford', 'teamRohan', 'Ford', 'teamRohan', 'Gate']);
  });

  test('a waypoint and a team rename in their scripts too, the team in its objects owners as well', () => {
    const map = buildMap();
    const waypoint = buildRenameBatch(toView(map), { kind: 'waypoint', index: 0 }, 'NorthGate', true)!;
    const team = buildRenameBatch(toView(map), { kind: 'team', index: 0 }, 'teamEorl', true)!;

    assert.strictEqual(waypoint.label, 'Rename waypoint to NorthGate in 1 script');
    assert.strictEqual(team.label, 'Rename team to teamEorl in 3 scripts');
    assert.deepStrictEqual(listTexts(parseMap(applyBoth(map, waypoint, team))), ['teamEorl', 'Ford', 'teamEorl', 'Ford', 'teamEorl', 'NorthGate']);
    assert.strictEqual(buildRenameBatch(toView(map), { kind: 'team', index: 0 }, ' teamRohan ', true), undefined);

    const owned = toView(map);

    owned.objects[0].properties.push({ key: 'originalOwner', value: { type: 'string', value: 'PlayerRohan/teamRohan' } });
    assert.deepStrictEqual(
      (buildRenameBatch(owned, { kind: 'team', index: 0 }, 'teamEorl', false) as { edits: unknown[] }).edits[1],
      { kind: 'property', owner: { object: 0 }, key: 'originalOwner', value: { type: 'string', value: 'PlayerRohan/teamEorl' } },
    );
  });

  test('a name another area, waypoint or team of the same owner goes by is refused', () => {
    const view = toView(
      parseMap(
        buildScriptedMap({
          waypoints: ['Gate', 'Hill'],
          areas: ['Ford', 'Field'],
          sides: ['North', 'South'],
          teams: [
            { name: 'Raiders', owner: 'North' },
            { name: 'Scouts', owner: 'North' },
            { name: 'Riders', owner: 'South' },
          ],
          slots: [],
        }),
      ),
    );

    assert.strictEqual(checkRename(view, { kind: 'area', index: 0 }, 'field'), 'This name is taken by another area.');
    assert.strictEqual(checkRename(view, { kind: 'waypoint', index: 0 }, 'Hill'), 'This name is taken by another waypoint.');
    assert.strictEqual(checkRename(view, { kind: 'team', index: 0 }, 'Scouts'), 'This name is taken by another team of North.');
    assert.strictEqual(checkRename(view, { kind: 'team', index: 0 }, 'North/Riders'), 'A team name is plain ASCII, without a slash.');
    assert.strictEqual(buildRenameBatch(view, { kind: 'area', index: 0 }, 'Field', true), undefined);
    assert.strictEqual(checkRename(view, { kind: 'team', index: 0 }, 'Riders'), undefined);
    assert.strictEqual(checkRename(view, { kind: 'area', index: 0 }, 'FORD'), undefined);
    assert.strictEqual(checkRename(view, { kind: 'waypoint', index: 0 }, 'Ford'), undefined);
  });

  test("a player's default team, team<Side> in any case, keeps its name", () => {
    const view = toView(
      parseMap(
        buildScriptedMap({
          sides: ['North'],
          teams: [
            { name: 'TEAMnorth', owner: 'North' },
            { name: 'teamSouth', owner: 'North' },
          ],
          slots: [],
        }),
      ),
    );

    assert.strictEqual(checkRename(view, { kind: 'team', index: 0 }, 'Guards'), 'The default team of North keeps its name: the game finds it as teamNorth.');
    assert.strictEqual(buildRenameBatch(view, { kind: 'team', index: 0 }, 'Guards', false), undefined);
    assert.strictEqual(checkRename(view, { kind: 'team', index: 1 }, 'Guards'), undefined);
  });

  test("renaming a waypoint takes along the teams' homes and reinforcement origins that name it", () => {
    const map = parseMap(
      buildScriptedMap({
        waypoints: ['Gate', 'Hill'],
        sides: ['North'],
        teams: [
          { name: 'Guards', owner: 'North', keys: { teamHome: 'Gate', teamReinforcementOrigin: 'Gate' } },
          { name: 'Scouts', owner: 'North', keys: { teamHome: 'Hill' } },
        ],
        slots: [[{ script: 'March', actions: [{ name: 'MOVE_TEAM_TO', parameters: [text(TEAM, 'Guards'), text(WAYPOINT, 'Gate')] }] }]],
      }),
    );
    const view = toView(map);

    assert.strictEqual(countNamingTeams(view, { kind: 'waypoint', index: 0 }), 1);

    const batch = buildRenameBatch(view, { kind: 'waypoint', index: 0 }, 'NorthGate', true)!;
    const after = parseMap(applyBoth(map, batch));
    const read = (team: number, key: string) => after.teams[team].entries.find((entry) => entry.key === key)?.value.value;

    assert.strictEqual(batch.label, 'Rename waypoint to NorthGate in 1 script and 1 team');
    assert.deepStrictEqual([read(0, 'teamHome'), read(0, 'teamReinforcementOrigin'), read(1, 'teamHome')], ['NorthGate', 'NorthGate', 'Hill']);
    assert.strictEqual(
      (buildRenameBatch(view, { kind: 'waypoint', index: 0 }, 'NorthGate', false) as { edits: unknown[] }).edits.length,
      1,
    );
  });

  test("renaming one player's team leaves another player's team of the same name, in scripts and in owners", () => {
    const map = parseMap(
      buildScriptedMap({
        sides: ['North', 'South'],
        teams: [
          { name: 'Raiders', owner: 'North' },
          { name: 'Raiders', owner: 'South' },
        ],
        owned: ['North/Raiders', 'South/Raiders', 'Raiders'],
        slots: [
          [
            { script: 'NorthBare', actions: [{ name: 'TEAM_KILL', parameters: [text(TEAM, 'Raiders')] }] },
            { script: 'NorthNamesSouth', actions: [{ name: 'TEAM_KILL', parameters: [text(TEAM, 'South/Raiders')] }] },
          ],
          [
            { script: 'SouthBare', actions: [{ name: 'TEAM_KILL', parameters: [text(TEAM, 'Raiders')] }] },
            { script: 'SouthNamesNorth', actions: [{ name: 'TEAM_KILL', parameters: [text(TEAM, 'North/Raiders')] }] },
          ],
        ],
      }),
    );
    const view = toView(map);

    assert.strictEqual(countNamingScripts(view, { kind: 'team', index: 0 }), 2);
    assert.strictEqual(countNamingScripts(view, { kind: 'team', index: 1 }), 2);

    const after = parseMap(applyBoth(map, buildRenameBatch(view, { kind: 'team', index: 0 }, 'Riders', true)!));
    const owners = after.objects.map((object) => object.properties.entries.find((entry) => entry.key === 'originalOwner')?.value.value);

    assert.deepStrictEqual(listTexts(after), ['Riders', 'South/Raiders', 'Raiders', 'North/Riders']);
    assert.deepStrictEqual(owners, ['North/Riders', 'South/Raiders', 'Raiders']);
  });
});

const applyBoth = (map: MapFile, ...batches: NonNullable<ReturnType<typeof buildRenameBatch>>[]) => {
  const document = createDocument(map);

  for (const batch of batches) {
    recordMapEdit({ fire: () => undefined }, document, batch);
  }
  return document.snapshot.body;
};
