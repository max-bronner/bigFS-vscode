import * as assert from 'assert';
import type * as vscode from 'vscode';
import { DEFAULT_BASE_HEIGHT, DEFAULT_BORDER, buildNewMap } from '../../formats/map/mapBuilder';
import { applyMapEdit, type MapEdit } from '../../formats/map/mapEdit';
import { findChunk, parseMap, writeMap, type MapFile } from '../../formats/map/mapFile';
import { planRemovePlayer, type PlayerRemovalInput } from '../../formats/map/mapPlayerRemoval';
import { findScriptReferences, getParameterKind, listScriptCalls } from '../../formats/map/mapScriptRefs';
import { getPlayerName, planSkirmishPlayers, readSidesInput } from '../../formats/map/mapSides';
import type { SnapshotDocument } from '../../platform/webview/snapshotEditor';
import { buildScriptedMap, text, type SynthScriptedMap } from './mapScriptSynth';
import { requireWithVscode } from './requireWithVscode';

const { recordMapEdit } = requireWithVscode(
  { window: { showErrorMessage: () => undefined } },
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  () => require('../../features/map/recordMapEdit') as typeof import('../../features/map/recordMapEdit'),
);

const TEAM = 3;
const WAYPOINT = 7;
const PLAYER = 11;

const SKIRMISH: SynthScriptedMap = {
  waypoints: ['Player_1_Start', 'Player_2_Start', 'Player_3_Start', 'Gate'],
  owned: ['Player_2/teamPlayer_2', 'Player_3/teamPlayer_3_2', '/team', 'teamPlayer_3_2', 'teamPlayer_2', 'player_3/TEAMPLAYER_3'],
  sides: ['', 'PlyrCreeps', 'Player_1', 'Player_2', 'Player_3'],
  teams: [
    { name: 'team', owner: '' },
    { name: 'teamPlyrCreeps', owner: 'PlyrCreeps' },
    { name: 'teamPlayer_1', owner: 'Player_1' },
    { name: 'teamPlayer_2', owner: 'Player_2' },
    { name: 'teamPlayer_3', owner: 'Player_3' },
    { name: 'teamPlayer_3_2', owner: 'Player_3', keys: { teamHome: 'Player_3_Start' } },
  ],
  slots: [
    [],
    [
      { script: 'HuntThird', actions: [{ name: 'MOVE_TEAM_TO', parameters: [text(TEAM, 'Player_3/teamPlayer_3'), text(WAYPOINT, 'Player_3_Start')] }] },
      { script: 'HuntSecond', actions: [{ name: 'MOVE_TEAM_TO', parameters: [text(TEAM, 'Player_2/teamPlayer_2'), text(WAYPOINT, 'Gate')] }] },
      { script: 'GiftThird', actions: [{ name: 'TEAM_TRANSFER_TO_PLAYER', parameters: [text(TEAM, 'teamPlyrCreeps'), text(PLAYER, 'Player_3')] }] },
      { script: 'GiftSecond', actions: [{ name: 'TEAM_TRANSFER_TO_PLAYER', parameters: [text(TEAM, 'teamPlyrCreeps'), text(PLAYER, 'player_2')] }] },
    ],
    [],
    [],
    [{ script: 'ThirdHome', actions: [{ name: 'MOVE_TEAM_TO', parameters: [text(TEAM, 'teamPlayer_3'), text(WAYPOINT, 'Player_3_Start')] }] }],
  ],
};

const toInput = (map: MapFile): PlayerRemovalInput => ({
  ...readSidesInput(map),
  objects: map.objects.map((object) => ({ index: object.index, properties: object.properties.entries })),
  references: findScriptReferences(map),
  scripts: map.scripts,
});

const readText = (entries: readonly { key: string; value: { value: unknown } }[], key: string) =>
  entries.find((entry) => entry.key === key)?.value.value;

const listWaypoints = (map: MapFile) =>
  map.objects.flatMap((object) => {
    const name = readText(object.properties.entries, 'waypointName');

    return name === undefined ? [] : [`${String(name)}#${String(readText(object.properties.entries, 'waypointID'))}`];
  });

const listTeams = (map: MapFile) =>
  map.teams.map((team) => `${String(readText(team.entries, 'teamOwner'))}/${String(readText(team.entries, 'teamName'))}`);

const listCalls = (map: MapFile) =>
  listScriptCalls(map).calls.map(
    (call) =>
      `${call.path[0]}:${call.parameters
        .filter((parameter, index) => getParameterKind(call.name, index, parameter.type))
        .map((parameter) => parameter.text)
        .join(',')}`,
  );

const removePlayer = (map: MapFile, name: string): { map: MapFile; plan: Exclude<ReturnType<typeof planRemovePlayer>, { refusal: string }> } => {
  const plan = planRemovePlayer(toInput(map), map.sides.findIndex((side) => getPlayerName(side.entries) === name));

  assert.ok(!('refusal' in plan), 'refusal' in plan ? plan.refusal : '');
  return { map: applyMapEdit(map, plan.edit as MapEdit), plan };
};

suite('Remove player', () => {
  test('removes a placeholder, its start and teams, and moves the later ones down with what names them', () => {
    const { map, plan } = removePlayer(parseMap(buildScriptedMap(SKIRMISH)), 'Player_2');

    assert.deepStrictEqual(map.problems, []);
    assert.deepStrictEqual(map.sides.map((side) => getPlayerName(side.entries)), ['', 'PlyrCreeps', 'Player_1', 'Player_2']);
    assert.deepStrictEqual(listWaypoints(map), ['Player_1_Start#1', 'Player_2_Start#3', 'Gate#4']);
    assert.deepStrictEqual(listTeams(map), ['/team', 'PlyrCreeps/teamPlyrCreeps', 'Player_1/teamPlayer_1', 'Player_2/teamPlayer_2', 'Player_2/teamPlayer_2_2']);
    assert.strictEqual(readText(map.teams[4].entries, 'teamHome'), 'Player_2_Start');
    assert.deepStrictEqual(
      map.objects.flatMap((object) => readText(object.properties.entries, 'originalOwner') ?? []),
      ['/team', 'Player_2/teamPlayer_2_2', '/team', 'teamPlayer_2_2', '/team', 'Player_2/teamPlayer_2'],
    );
    assert.strictEqual(map.scripts.length, 4);
    assert.deepStrictEqual(listCalls(map), [
      '1:Player_2/teamPlayer_2,Player_2_Start',
      '1:Player_2 (removed)/teamPlayer_2,Gate',
      '1:teamPlyrCreeps,Player_2',
      '1:teamPlyrCreeps,Player_2 (removed)',
      '3:teamPlayer_2,Player_2_Start',
    ]);
    assert.deepStrictEqual(
      map.scripts[1].map((node) => `${node.name} ${node.active ? 'on' : 'off'}`),
      ['HuntThird on', 'HuntSecond off', 'GiftThird on', 'GiftSecond off'],
    );
    assert.deepStrictEqual(plan.renamed, [['Player_3', 'Player_2']]);
    assert.strictEqual(plan.orphanedScripts, 2);
    assert.strictEqual(plan.edit.label, 'Remove player Player_2 and renumber one player');
  });

  test('removing the last placeholder renames nothing, and the neutral player is refused', () => {
    const read = parseMap(buildScriptedMap(SKIRMISH));
    const { map, plan } = removePlayer(read, 'Player_3');

    assert.deepStrictEqual(map.sides.map((side) => getPlayerName(side.entries)), ['', 'PlyrCreeps', 'Player_1', 'Player_2']);
    assert.deepStrictEqual(listWaypoints(map), ['Player_1_Start#1', 'Player_2_Start#2', 'Gate#4']);
    assert.deepStrictEqual(plan.renamed, []);
    assert.strictEqual(plan.edit.label, 'Remove player Player_3');
    assert.deepStrictEqual(planRemovePlayer(toInput(read), 0), { refusal: 'The neutral player stays: every map holds it' });
  });

  test('keeps the library lists paired with the players, and undo gives the file back byte for byte', () => {
    const bytes = buildNewMap({
      width: 120,
      height: 100,
      border: DEFAULT_BORDER,
      baseTexture: { name: 'GrassTest01', width: 4 },
      baseHeight: DEFAULT_BASE_HEIGHT,
      players: 4,
      weather: 0,
      mapName: 'Map:Test',
      factions: [{ faction: 'FactionMen', side: 'Men' }],
      factionSides: new Map([['factionmen', 'Men']]),
    });
    const document: SnapshotDocument<MapFile> = {
      uri: { path: '/maps/a/a.map' } as vscode.Uri,
      snapshot: parseMap(bytes),
      isReadOnly: false,
      views: new Set(),
      dispose: () => undefined,
    };
    const steps: { undo(): void; redo(): void }[] = [];
    const before = document.snapshot;
    const plan = planRemovePlayer(toInput(before), before.sides.findIndex((side) => getPlayerName(side.entries) === 'Player_2'));

    assert.ok(!('refusal' in plan));
    recordMapEdit({ fire: (event) => steps.push(event) }, document, plan.edit as MapEdit);

    const after = document.snapshot;
    const libraries = findChunk(after.chunks, 'LibraryMapLists')!;

    assert.deepStrictEqual(after.problems, []);
    assert.strictEqual(after.sides.length, before.sides.length - 1);
    assert.strictEqual(libraries.children!.length, after.sides.length);
    assert.strictEqual(findChunk(after.chunks, 'PlayerScriptsList')!.children!.length, after.sides.length);
    assert.deepStrictEqual(
      after.sides.flatMap((side) => /^Player_/.test(getPlayerName(side.entries) ?? '') ? [getPlayerName(side.entries)] : []),
      ['Player_1', 'Player_2', 'Player_3'],
    );
    assert.deepStrictEqual(listWaypoints(after).filter((name) => /_Start/.test(name)).map((name) => name.split('#')[0]), ['Player_1_Start', 'Player_2_Start', 'Player_3_Start']);

    steps[0].undo();
    assert.deepStrictEqual(writeMap(document.snapshot), writeMap(before));
    steps[0].redo();
    assert.strictEqual(document.snapshot.sides.length, before.sides.length - 1);

    const added = planSkirmishPlayers(readSidesInput(document.snapshot), 4, [{ faction: 'FactionMen', side: 'Men' }]);

    assert.ok(!('refusal' in added));

    const readded = applyMapEdit(document.snapshot, added.edit as MapEdit);

    assert.strictEqual(findChunk(readded.chunks, 'LibraryMapLists')!.children!.length, readded.sides.length);
  });

  test('a team the batch keeps refuses the removal of its owner', () => {
    const map = parseMap(buildScriptedMap(SKIRMISH));

    assert.throws(() => applyMapEdit(map, { kind: 'sideDelete', index: 4 }), /Team teamPlayer_3 belongs to Player_3, whom this edit removes/);
    assert.throws(() => applyMapEdit(map, { kind: 'sideDelete', index: 0 }), /neutral player stays/);
    assert.throws(() => applyMapEdit(map, { kind: 'teamDelete', index: 9 }), /no such team/);
  });
});
