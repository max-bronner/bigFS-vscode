import * as assert from 'assert';
import { applyMapEdit } from '../../formats/map/mapEdit';
import { findChunk, parseMap, type MapFile } from '../../formats/map/mapFile';
import {
  countScripts,
  findScriptReferences,
  getParameterKind,
  listReferencesTo,
  listScriptCalls,
} from '../../formats/map/mapScriptRefs';
import { buildScriptedMap, text, type SynthScriptedMap } from './mapScriptSynth';

const TEAM = 3;
const COUNTER = 4;
const WAYPOINT = 7;
const AREA = 9;
const UNIT = 14;
const PATH = 24;

const SPEC: SynthScriptedMap = {
  waypoints: [['Gate', 'RoadIn'], 'Hill'],
  objects: ['Gatekeeper'],
  areas: ['Ford', 'Gate'],
  teams: ['teamRohan'],
  slots: [
    [],
    [
      {
        script: 'Intro',
        conditions: [[{ name: 'TEAM_ENTERED_AREA_PARTIALLY', parameters: [text(TEAM, 'teamRohan'), text(AREA, 'Ford'), text(0, '')] }]],
        actions: [
          { name: 'MOVE_TEAM_TO', parameters: [text(TEAM, 'teamRohan'), text(WAYPOINT, 'Gate')] },
          { name: 'SET_COUNTER', parameters: [text(COUNTER, 'Gate'), text(0, '')] },
        ],
      },
      {
        group: 'Waves',
        children: [
          {
            script: 'Attack',
            conditions: [[{ name: 'NAMED_INSIDE_AREA', parameters: [text(UNIT, 'Gatekeeper'), text(AREA, 'Gate')] }]],
            actions: [{ name: 'TEAM_FOLLOW_WAYPOINTS', parameters: [text(TEAM, 'teamRohan'), text(PATH, 'RoadIn'), { coord: [1, 2, 3] }] }],
            actionsFalse: [{ name: 'NAMED_KILL', parameters: [text(UNIT, 'Gatekeeper')] }],
          },
        ],
      },
    ],
  ],
};

const readMap = (spec: SynthScriptedMap = SPEC): MapFile => parseMap(buildScriptedMap(spec));

const chunkBytes = (map: MapFile, name: string) => {
  const chunk = findChunk(map.chunks, name)!;

  return Array.from(map.body.subarray(chunk.header, chunk.end));
};

suite('Map script references', () => {
  test('each kind is found in conditions, actions and else actions, with its script and path', () => {
    const references = findScriptReferences(readMap());
    const brief = references.map(({ kind, name, path, script, part }) => `${kind} ${name} ${path.join('/')} ${script} ${part}`);

    assert.deepStrictEqual(brief, [
      'team teamRohan 1/0 Intro condition',
      'area Ford 1/0 Intro condition',
      'team teamRohan 1/0 Intro action',
      'waypoint Gate 1/0 Intro action',
      'unit Gatekeeper 1/1/0 Attack condition',
      'area Gate 1/1/0 Attack condition',
      'team teamRohan 1/1/0 Attack action',
      'path RoadIn 1/1/0 Attack action',
      'unit Gatekeeper 1/1/0 Attack else',
    ]);
    assert.strictEqual(references[3].call, 'MOVE_TEAM_TO(teamRohan, Gate)');
    assert.strictEqual(references[7].call, 'TEAM_FOLLOW_WAYPOINTS(teamRohan, RoadIn, (1, 2, 3))');
  });

  test("a parameter's kind comes from its call's name, the ordinal only for a call the table lacks", () => {
    assert.strictEqual(getParameterKind('MOVE_TEAM_TO', 1, 99), 'waypoint');
    assert.strictEqual(getParameterKind('move_team_to', 1, 99), 'waypoint');
    assert.strictEqual(getParameterKind('MOVE_TEAM_TO', 2, WAYPOINT), undefined);
    assert.strictEqual(getParameterKind('SET_COUNTER', 0, COUNTER), undefined);
    assert.strictEqual(getParameterKind('SOME_FUTURE_VERB', 0, AREA), 'area');
    assert.strictEqual(getParameterKind('SOME_FUTURE_VERB', 0, COUNTER), undefined);
  });

  test("a counter holding a waypoint's name is not a reference to it, and a script naming a thing twice counts once", () => {
    const references = findScriptReferences(readMap());
    const gate = listReferencesTo(references, [{ kind: 'waypoint', name: 'Gate' }]);
    const rohan = listReferencesTo(references, [{ kind: 'team', name: 'teamRohan' }]);

    assert.deepStrictEqual(gate.map((reference) => reference.call), ['MOVE_TEAM_TO(teamRohan, Gate)']);
    assert.strictEqual(rohan.length, 3);
    assert.strictEqual(countScripts(rohan), 2);
    assert.deepStrictEqual(listReferencesTo(references, [{ kind: 'area', name: '' }]), []);
  });

  test('a call at a version mint2 refuses is left out and told', () => {
    const map = readMap({
      areas: ['Ford'],
      slots: [[{ script: 'Odd', actions: [{ name: 'TEAM_GUARD_AREA', parameters: [text(TEAM, 'teamA'), text(AREA, 'Ford')], version: 9 }] }]],
    });
    const { calls, problems } = listScriptCalls(map);

    assert.strictEqual(calls.length, 0);
    assert.match(problems[0], /ScriptAction version 9/);
    assert.deepStrictEqual(findScriptReferences(map), []);
  });
});

suite('Map script renames', () => {
  test('only the parameters of that kind holding the name change, and the chunks around them keep their bytes', () => {
    const before = readMap();
    const after = applyMapEdit(before, { kind: 'scriptRename', target: 'waypoint', from: 'Gate', to: 'NorthGate' });
    const calls = listScriptCalls(after).calls;

    assert.deepStrictEqual(listScriptCalls(after).problems, []);
    assert.deepStrictEqual(calls[1].parameters.map((parameter) => parameter.text), ['teamRohan', 'NorthGate']);
    assert.deepStrictEqual(calls[2].parameters.map((parameter) => parameter.text), ['Gate', '']);
    assert.deepStrictEqual(calls[3].parameters.map((parameter) => parameter.text), ['Gatekeeper', 'Gate']);
    for (const name of ['ObjectsList', 'Teams', 'TriggerAreas', 'MysteryChunk']) {
      assert.deepStrictEqual(chunkBytes(after, name), chunkBytes(before, name), name);
    }
  });

  test('a longer or shorter name shifts what follows and every chunk holding it grows or shrinks', () => {
    const before = readMap();

    for (const to of ['A', 'AFarLongerNameForTheFord']) {
      const after = applyMapEdit(before, { kind: 'scriptRename', target: 'area', from: 'Ford', to });
      const scripts = findChunk(after.chunks, 'PlayerScriptsList')!;
      const delta = to.length - 'Ford'.length;

      assert.strictEqual(scripts.end - scripts.start, findChunk(before.chunks, 'PlayerScriptsList')!.end - findChunk(before.chunks, 'PlayerScriptsList')!.start + delta);
      assert.deepStrictEqual(after.problems, []);
      assert.deepStrictEqual(
        findScriptReferences(after).map((reference) => `${reference.kind} ${reference.name}`),
        findScriptReferences(before).map((reference) => `${reference.kind} ${reference.name === 'Ford' ? to : reference.name}`),
      );
      assert.deepStrictEqual(chunkBytes(after, 'MysteryChunk'), chunkBytes(before, 'MysteryChunk'));
    }
  });

  test('a script tree with a chunk version mint2 refuses is not rewritten', () => {
    const map = readMap({
      areas: ['Ford'],
      slots: [
        [
          { script: 'Fine', actions: [{ name: 'TEAM_GUARD_AREA', parameters: [text(TEAM, 'teamA'), text(AREA, 'Ford')] }] },
          { script: 'Odd', conditions: [[{ name: 'CONDITION_TRUE', parameters: [], version: 7 }]] },
        ],
      ],
    });

    assert.throws(() => applyMapEdit(map, { kind: 'scriptRename', target: 'area', from: 'Ford', to: 'Gate' }), /could not be read whole.*Condition version 7/);
  });

  test('an empty name, an unknown kind and two renames of one parameter are refused', () => {
    const map = readMap();

    assert.throws(() => applyMapEdit(map, { kind: 'scriptRename', target: 'area', from: 'Ford', to: ' ' }), /cannot be empty/);
    assert.throws(
      () => applyMapEdit(map, { kind: 'scriptRename', target: 'counter' as 'area', from: 'Ford', to: 'B' }),
      /not one the map editor sends/,
    );
    assert.throws(
      () =>
        applyMapEdit(map, {
          kind: 'batch',
          edits: [
            { kind: 'scriptRename', target: 'area', from: 'Ford', to: 'B' },
            { kind: 'scriptRename', target: 'area', from: 'Ford', to: 'C' },
          ],
        }),
      /same script parameter/,
    );
  });
});

const SHARED_TEAM: SynthScriptedMap = {
  waypoints: ['Gate'],
  sides: ['North', 'South'],
  teams: [
    { name: 'Raiders', owner: 'North' },
    { name: 'Raiders', owner: 'South' },
  ],
  slots: [
    [
      { script: 'NorthBare', actions: [{ name: 'MOVE_TEAM_TO', parameters: [text(TEAM, 'Raiders'), text(WAYPOINT, 'Gate')] }] },
      { script: 'NorthNamesSouth', actions: [{ name: 'TEAM_KILL', parameters: [text(TEAM, 'South/Raiders')] }] },
    ],
    [
      { script: 'SouthBare', actions: [{ name: 'TEAM_KILL', parameters: [text(TEAM, 'Raiders')] }] },
      { script: 'SouthNamesNorth', actions: [{ name: 'MOVE_TEAM_TO', parameters: [text(TEAM, 'North/Raiders'), text(WAYPOINT, 'Gate')] }] },
    ],
  ],
};

const listTeamTexts = (map: MapFile) =>
  listScriptCalls(map).calls.flatMap((call) =>
    call.parameters.filter((parameter, index) => getParameterKind(call.name, index, parameter.type) === 'team').map((parameter) => parameter.text),
  );

suite('Map script team owners', () => {
  test("a team written Owner/team is that owner's, a bare one the side's whose scripts hold it", () => {
    const references = findScriptReferences(readMap(SHARED_TEAM)).filter((reference) => reference.kind === 'team');

    assert.deepStrictEqual(
      references.map(({ owner, name, script }) => `${owner}/${name} ${script}`),
      ['North/Raiders NorthBare', 'South/Raiders NorthNamesSouth', 'South/Raiders SouthBare', 'North/Raiders SouthNamesNorth'],
    );
    assert.deepStrictEqual(
      listReferencesTo(references, [{ kind: 'team', name: 'Raiders', owner: 'North' }]).map((reference) => reference.script),
      ['NorthBare', 'SouthNamesNorth'],
    );
  });

  test("renaming one owner's team rewrites only the parameters naming it, keeping the owner written", () => {
    const after = applyMapEdit(readMap(SHARED_TEAM), { kind: 'scriptRename', target: 'team', owner: 'North', from: 'Raiders', to: 'Riders' });

    assert.deepStrictEqual(listTeamTexts(after), ['Riders', 'South/Raiders', 'Raiders', 'North/Riders']);
    assert.deepStrictEqual(after.problems, []);
  });

  test('a unit written Side/Name is the object called Name, and a path label matches in any case', () => {
    const map = readMap({
      objects: ['Gatekeeper'],
      sides: ['North'],
      slots: [
        [
          { script: 'Kill', actions: [{ name: 'NAMED_KILL', parameters: [text(UNIT, 'North/Gatekeeper')] }] },
          { script: 'Walk', actions: [{ name: 'NAMED_FOLLOW_WAYPOINTS', parameters: [text(UNIT, 'Gatekeeper'), text(PATH, 'ROADIN')] }] },
        ],
      ],
    });
    const references = findScriptReferences(map);

    assert.deepStrictEqual(
      listReferencesTo(references, [{ kind: 'unit', name: 'Gatekeeper' }]).map((reference) => reference.script),
      ['Kill', 'Walk'],
    );
    assert.deepStrictEqual(
      listReferencesTo(references, [{ kind: 'path', name: 'RoadIn' }]).map((reference) => reference.script),
      ['Walk'],
    );

    const after = applyMapEdit(map, { kind: 'scriptRename', target: 'unit', from: 'Gatekeeper', to: 'Warden' });

    assert.deepStrictEqual(
      listScriptCalls(after).calls.map((call) => call.parameters[0].text),
      ['North/Warden', 'Warden'],
    );
  });

  test('a team rename without its owner or to a name with a slash is refused', () => {
    const map = readMap(SHARED_TEAM);

    assert.throws(() => applyMapEdit(map, { kind: 'scriptRename', target: 'team', from: 'Raiders', to: 'Riders' }), /not one the map editor sends/);
    assert.throws(() => applyMapEdit(map, { kind: 'scriptRename', target: 'team', owner: 'North', from: 'Raiders', to: 'A/B' }), /without a slash/);
  });
});
