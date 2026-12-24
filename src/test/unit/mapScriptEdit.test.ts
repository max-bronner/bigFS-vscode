import * as assert from 'assert';
import { applyMapEdit, type MapEdit } from '../../formats/map/mapEdit';
import { parseMap, writeMap, type MapFile, type MapScriptNode } from '../../formats/map/mapFile';
import { encodeScriptLists } from '../../formats/map/mapScriptCodec';
import { applyScriptEdits, type ScriptEdit } from '../../formats/map/mapScriptEdit';
import { buildCallCatalogue, createCall, findCall, readScriptVersions, searchCalls } from '../../game/mapScripts/callCatalogue';
import { addCall, addOrGroup, moveCall, removeCall, setCallEnabled, setCallValue } from '../../game/mapScripts/editScriptLines';
import { copyWithNewNames, listPlayerScriptNames, listRenameEdits, makeUniqueScriptName, renameWithin, type ScriptOfKind } from '../../game/mapScripts/editScripts';
import { indexScripts, listCounterNames, listScriptReferrers, type ScriptMapSource } from '../../game/mapScripts/indexScripts';
import { buildRecipe, type RecipeAnswers, type RecipeContext } from '../../game/mapScripts/scriptRecipes';
import { createScriptEditing, SCRIPT_CLIPBOARD_HEADER } from '../../webview/map/scripts/scriptEditing';
import { buildScriptedMap, text, type SynthScriptedMap } from './mapScriptSynth';
import { requireWithVscode } from './requireWithVscode';

const COUNTER = 4;
const FLAG = 5;
const SCRIPT = 2;

const SPEC: SynthScriptedMap = {
  objects: ['Warden'],
  waypoints: ['Spawn'],
  areas: ['Ford'],
  sides: ['PlyrOne', 'PlyrTwo'],
  teams: [{ name: 'riders', owner: 'PlyrOne' }],
  slots: [
    [
      { script: 'Open', actions: [{ name: 'SET_FLAG', parameters: [text(FLAG, 'Opened'), text(8, '')] }] },
      {
        group: 'Gate',
        children: [{ script: 'Caller', actions: [{ name: 'CALL_SUBROUTINE', parameters: [text(SCRIPT, 'Open')] }] }],
      },
      { script: 'Count', conditions: [[{ name: 'COUNTER', parameters: [text(COUNTER, 'Waves'), text(6, ''), text(0, '')] }]] },
    ],
    [],
  ],
};

const load = (): MapFile => parseMap(buildScriptedMap(SPEC));

const reread = (map: MapFile): MapFile => parseMap(writeMap(map));

const names = (map: MapFile): string[] => {
  const walk = (nodes: readonly MapScriptNode[]): string[] => nodes.flatMap((node) => [node.name, ...(node.kind === 'group' ? walk(node.children) : [])]);

  return map.scripts.flatMap(walk);
};

const nodeBytes = (map: MapFile): string[] => {
  const list = map.chunks.find((chunk) => chunk.name === 'PlayerScriptsList')!.children![0];

  return list.children!.map((chunk) => Buffer.from(map.body.subarray(chunk.header, chunk.end)).toString('hex'));
};

const script = (map: MapFile, at: number): ScriptOfKind => map.scripts[0][at] as ScriptOfKind;

const catalogue = buildCallCatalogue({});

const action = (name: string) => createCall(findCall(catalogue, name, 'action')!, readScriptVersions([]));

suite('map script writing', () => {
  test('the model writes back the lists it read', () => {
    const map = load();
    const list = map.chunks.find((chunk) => chunk.name === 'PlayerScriptsList')!;

    assert.deepStrictEqual(Buffer.from(encodeScriptLists(map)!), Buffer.from(map.body.subarray(list.start, list.end)));
  });

  test('rewriting one script keeps the bytes of the others', () => {
    const map = load();
    const node = { ...script(map, 0), name: 'Opening' };
    const next = reread(applyMapEdit(map, { kind: 'scriptSet', path: [0, 0], node }));
    const [before, after] = [nodeBytes(map), nodeBytes(next)];

    assert.strictEqual(next.scripts[0][0].name, 'Opening');
    assert.notStrictEqual(after[0], before[0]);
    assert.deepStrictEqual(after.slice(1), before.slice(1));
  });

  test('an unchanged rewrite gives the same file', () => {
    const map = load();

    assert.deepStrictEqual(Buffer.from(writeMap(applyMapEdit(map, { kind: 'scriptSet', path: [0, 0], node: script(map, 0) }))), Buffer.from(writeMap(map)));
  });

  test('inserting, moving and deleting read back as applied to the tree', () => {
    const map = load();
    const edits: ScriptEdit[][] = [
      [{ kind: 'scriptInsert', parent: [0, 1], index: 1, nodes: [{ ...script(map, 0), name: 'Copy' }] }],
      [{ kind: 'scriptMove', paths: [[0, 0]], parent: [0, 1], index: 0 }],
      [{ kind: 'scriptDelete', path: [0, 1] }],
    ];
    let current = map;

    for (const step of edits) {
      const expected = applyScriptEdits(current.scripts, step);

      current = reread(applyMapEdit(current, { kind: 'batch', edits: step }));
      assert.deepStrictEqual(
        current.scripts.map((list) => list.map((node) => node.name)),
        expected.map((list) => list.map((node) => node.name)),
      );
    }
    assert.deepStrictEqual(names(current), ['Gate', 'Open', 'Caller', 'Copy']);
  });

  test('a moved script keeps its bytes', () => {
    const map = load();
    const next = reread(applyMapEdit(map, { kind: 'scriptMove', paths: [[0, 0]], parent: [0], index: 3 }));

    assert.strictEqual(nodeBytes(next)[2], nodeBytes(map)[0]);
  });

  test('a group cannot move into itself', () => {
    assert.throws(() => applyMapEdit(load(), { kind: 'scriptMove', paths: [[0, 1]], parent: [0, 1], index: 0 }), /itself/);
  });

  test('a team with units is written as the shipped maps write one', () => {
    const next = reread(applyMapEdit(load(), { kind: 'teamAdd', name: 'Wave', owner: 'PlyrTwo', units: [{ template: 'GondorFighter', count: 3 }] }));
    const team = next.teams.find((candidate) => candidate.entries.some((entry) => entry.value.value === 'Wave'))!;
    const read = (key: string) => team.entries.find((entry) => entry.key === key)?.value.value;

    assert.strictEqual(read('teamOwner'), 'PlyrTwo');
    assert.strictEqual(read('teamUnitType1'), 'GondorFighter');
    assert.strictEqual(read('teamUnitMaxCount1'), 3);
    assert.strictEqual(read('teamUnitMinCount1'), 3);
    assert.strictEqual(read('teamMaxInstances'), 1);
  });
});

suite('script editing', () => {
  test('the catalogue offers the calls of both sources and finds them in plain words', () => {
    const both = buildCallCatalogue({ MADE_UP_ACTION: { title: 'Invented/Do a made up thing', help: '', parts: ['action'] } });

    assert.ok(findCall(both, 'MADE_UP_ACTION', 'action'));
    assert.strictEqual(findCall(both, 'MADE_UP_ACTION', 'action')!.types, undefined);
    assert.strictEqual(searchCalls(both, 'reinforcement team')[0].name, 'CREATE_REINFORCEMENT_TEAM');
  });

  test('a condition takes the place of "always", and removing the last brings it back', () => {
    const versions = readScriptVersions(load().scripts);
    const start: ScriptOfKind = { ...script(load(), 0), conditions: [[createCall({ name: 'CONDITION_TRUE', part: 'condition', ordinal: 3, types: [] }, versions)]] };
    const expired = createCall(findCall(catalogue, 'TIMER_EXPIRED', 'condition')!, versions);
    const { node, line } = addCall(start, 'condition', 0, expired);

    assert.deepStrictEqual(node.conditions.map((and) => and.map((call) => call.name)), [['TIMER_EXPIRED']]);
    assert.deepStrictEqual(removeCall(node, line, versions).conditions.map((and) => and.map((call) => call.name)), [['CONDITION_TRUE']]);
    assert.strictEqual(addOrGroup(node, expired).node.conditions.length, 2);
  });

  test('lines move, switch off and take values, and read back so', () => {
    const map = load();
    const { node } = addCall(script(map, 0), 'action', 0, action('TEAM_HUNT'));
    const moved = moveCall(node, { part: 'action', group: 0, index: 1 }, -1)!;
    const valued = setCallValue(moved.node, moved.line, 0, { type: 3, int: 0, real: 0, text: 'riders' });
    const off = setCallEnabled(valued, moved.line, false);
    const read = script(reread(applyMapEdit(map, { kind: 'scriptSet', path: [0, 0], node: off })), 0);

    assert.deepStrictEqual(read.actions.map((call) => call.name), ['TEAM_HUNT', 'SET_FLAG']);
    assert.deepStrictEqual(read.actions[0].parameters, ['riders']);
    assert.strictEqual(read.actions[0].enabled, false);
    assert.strictEqual(read.actions[1].enabled, true);
  });

  test('copies get names of their own and keep calling each other', () => {
    const map = load();
    const [first, group] = copyWithNewNames(map.scripts[0], new Set(['open', 'gate', 'caller', 'count']));

    assert.deepStrictEqual([first.name, group.name], ['Open 2', 'Gate 2']);
    assert.strictEqual((group as Extract<MapScriptNode, { kind: 'group' }>).children[0].name, 'Caller 2');
    assert.deepStrictEqual(((group as Extract<MapScriptNode, { kind: 'group' }>).children[0] as ScriptOfKind).actions[0].parameters, ['Open 2']);
    assert.strictEqual(makeUniqueScriptName('Open 2', new Set(['open 2'])), 'Open 3');
  });

  test('a rename is followed by the calls that name the script', () => {
    const map = load();
    const sides = ['PlyrOne', 'PlyrTwo'];
    const edits = listRenameEdits(map.scripts, sides, 0, 'Open', 'Unbar', '0/0');
    const renamed = renameWithin(script(map, 0), sides, 0, 'Open', 'Unbar');
    const next = reread(applyMapEdit(map, { kind: 'batch', edits: [{ kind: 'scriptSet', path: [0, 0], node: { ...renamed, name: 'Unbar' } }, ...edits] }));
    const caller = (next.scripts[0][1] as Extract<MapScriptNode, { kind: 'group' }>).children[0] as ScriptOfKind;

    assert.strictEqual(edits.length, 1);
    assert.deepStrictEqual(caller.actions[0].parameters, ['Unbar']);
  });

  const toSource = (map: MapFile): ScriptMapSource => ({
    scripts: map.scripts,
    sides: map.sides.map((side) => side.entries),
    teams: map.teams.map((team) => team.entries),
    objects: map.objects.map((object) => ({ properties: object.properties.entries })),
    triggerAreas: map.triggerAreas,
    cameras: [],
  });

  test('deleting names what still calls the script, but not what goes with it', () => {
    const index = indexScripts(toSource(load()));

    assert.deepStrictEqual(listScriptReferrers(index, [index.byKey.get('0/0')!]), ['Caller']);
    assert.deepStrictEqual(listScriptReferrers(index, [index.byKey.get('0/0')!, index.byKey.get('0/1')!]), []);
  });

  test('copy and paste make one step with fresh names, and refuse other text', () => {
    const map = load();
    const sent: MapEdit[] = [];
    const notices: string[] = [];
    const editing = createScriptEditing({
      getMap: () => ({ scripts: map.scripts, teams: [] }) as never,
      getIndex: () => indexScripts(toSource(map)),
      commit: (edit) => sent.push(edit),
      select: () => undefined,
      notify: (message) => notices.push(message),
    });
    const index = indexScripts(toSource(map));
    const clipboard = editing.copy([index.byKey.get('0/0')!]);

    assert.ok(clipboard.startsWith(SCRIPT_CLIPBOARD_HEADER));
    assert.strictEqual(editing.paste(clipboard, { parent: [1], index: 0 }), true);
    assert.strictEqual(editing.paste('something else', { parent: [1], index: 0 }), false);
    editing.paste(`${SCRIPT_CLIPBOARD_HEADER}\n[{"kind":"script"}]`, { parent: [1], index: 0 });
    assert.strictEqual(notices.length, 1);

    const next = reread(applyMapEdit(map, sent[0]));

    assert.strictEqual(sent.length, 1);
    assert.deepStrictEqual(next.scripts[1].map((node) => node.name), ['Open']);
  });

  test('a recipe makes the team, waypoint, area and script as one edit', () => {
    const map = load();
    const context: RecipeContext = {
      catalogue,
      versions: readScriptVersions(map.scripts),
      sides: ['PlyrOne', 'PlyrTwo'],
      scriptNames: [new Set(), new Set()],
      listLengths: map.scripts.map((list) => list.length),
      teams: new Map([['riders', 'PlyrOne']]),
      waypointNames: new Set(['Spawn']),
      areaNames: new Set(['Ford']),
      unitNames: new Set(['Warden']),
      counterNames: new Set(),
      objectCount: map.objects.length,
      nextWaypointId: 2,
      waypointTemplate: '*Waypoints/Waypoint',
    };
    const built = buildRecipe(
      'ambush',
      { area: { points: [[0, 0], [10, 0], [10, 10]] }, player: '<Local Player>', owner: 'PlyrTwo', team: { units: [{ template: 'GondorFighter', count: 2 }] }, from: { x: 5, y: 5 }, behaviour: 'hunt' },
      context,
    );

    assert.ok(!('missing' in built));
    assert.deepStrictEqual(built.edits.map((edit) => edit.kind), ['areaAdd', 'teamAdd', 'objectAdd', 'scriptInsert']);

    const next = reread(applyMapEdit(map, { kind: 'batch', edits: built.edits }));
    const made = next.scripts[built.open.slot][built.open.index] as ScriptOfKind;

    assert.strictEqual(built.open.slot, 1);
    assert.deepStrictEqual(made.conditions[0][0].parameters, ['<Local Player>', 'Ambush area 1']);
    assert.deepStrictEqual(made.actions.map((call) => [call.name, ...call.parameters]), [
      ['CREATE_REINFORCEMENT_TEAM', 'Ambush team 1', 'Ambush point 1'],
      ['TEAM_HUNT', 'Ambush team 1'],
    ]);
    assert.ok('missing' in buildRecipe('ambush', {}, context));
  });

  test('a recipe used again names timers and counters of its own', () => {
    let map = load();
    const namesUsed = (recipe: 'timer' | 'count' | 'reinforce', answers: RecipeAnswers) => {
      const before = listCounterNames(indexScripts(toSource(map)));
      const built = buildRecipe(recipe, answers, {
        catalogue,
        versions: readScriptVersions(map.scripts),
        sides: ['PlyrOne', 'PlyrTwo'],
        scriptNames: map.scripts.map((nodes) => new Set(listPlayerScriptNames(nodes))),
        listLengths: map.scripts.map((nodes) => nodes.length),
        teams: new Map(),
        waypointNames: new Set(['Spawn']),
        areaNames: new Set(),
        unitNames: new Set(),
        counterNames: before,
        objectCount: map.objects.length,
        nextWaypointId: 2,
        waypointTemplate: '*Waypoints/Waypoint',
      });

      assert.ok(!('missing' in built));
      map = reread(applyMapEdit(map, { kind: 'batch', edits: built.edits }));

      const added = [...listCounterNames(indexScripts(toSource(map)))].filter((name) => !before.has(name));

      assert.strictEqual(added.length, 1, `${recipe} names one of its own`);
      return added[0];
    };
    const units = [{ name: 'Warden' }];
    const reinforce: RecipeAnswers = { seconds: 5, owner: 'PlyrTwo', team: { name: 'riders' }, from: { name: 'Spawn' }, to: { name: 'Spawn' } };

    assert.notStrictEqual(namesUsed('timer', { seconds: 10, repeats: false }), namesUsed('timer', { seconds: 60, repeats: false }));
    assert.notStrictEqual(namesUsed('count', { units }), namesUsed('count', { units }));
    assert.notStrictEqual(namesUsed('reinforce', reinforce), namesUsed('reinforce', reinforce));
  });
});

suite('a new message text', () => {
  const vscode = { l10n: { t: (text: string) => text }, Uri: { joinPath: (base: { path: string }, ...parts: string[]) => ({ path: [base.path, ...parts].join('/').replace(/\/[^/]+\/\.\./g, '') }) }, FileSystemError: class {} };
  const { addMapString } = requireWithVscode(vscode, () => ({
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded while the stand-in for vscode is in place
    ...(require('../../services/map/mapSettingsFiles') as typeof import('../../services/map/mapSettingsFiles')),
  }));

  test('is added to the map.str beside the map, the other records kept', async () => {
    let written: Uint8Array = new Uint8Array();
    let held: Uint8Array = Buffer.from('SCRIPT:Old\r\n"Kept"\r\nEND\r\n');
    const fs = {
      readFile: async () => held,
      writeFile: async (_: unknown, bytes: Uint8Array) => {
        written = bytes;
        held = bytes;
      },
      stat: async () => ({}),
    };

    await addMapString(fs as never, { path: '/maps/a/a.map' } as never, 'SCRIPT:New', 'They "come"\nnow');
    assert.strictEqual(Buffer.from(written).toString('latin1'), 'SCRIPT:Old\r\n"Kept"\r\nEND\r\n\r\nSCRIPT:New\r\n"They \'come\'\\nnow"\r\nEND\r\n');
    await assert.rejects(addMapString(fs as never, { path: '/maps/a/a.map' } as never, 'script:old', 'Again'), /holds the label/);
    await assert.rejects(addMapString(fs as never, { path: '/maps/a/a.map' } as never, 'no label', 'Text'), /needs a label/);
  });
});
