import * as assert from 'assert';
import { findChunk, parseMap, type MapFile } from '../../formats/map/mapFile';
import { encodeScriptLists } from '../../formats/map/mapScriptCodec';
import { listNamedCameras } from '../../formats/map/mapScriptExtras';
import { describeScriptNode, toSentenceText } from '../../game/mapScripts/describeScript';
import { indexScripts, listUsedNames, matchesSearch, type ScriptIndex, type ScriptMapSource } from '../../game/mapScripts/indexScripts';
import { createScriptItemFinder, listScriptItems } from '../../game/mapScripts/listScriptItems';
import { isLibraryMap, readScriptHelp } from '../../game/mapScripts/readScriptInfo';
import { collectScriptFacts, type ScriptFacts } from '../../game/mapScripts/scriptUses';
import { listScriptValues } from '../../game/mapScripts/scriptValues';
import { toCallName } from '../../game/mapScripts/toCallName';
import { buildScriptedMap, text, type SynthCall, type SynthScriptedMap } from './mapScriptSynth';

const TEAM = 3;
const COUNTER = 4;
const FLAG = 5;
const BOOLEAN = 8;
const WAYPOINT = 7;
const AREA = 9;
const UNIT = 14;
const SCRIPT = 2;
const REFERENCE = 54;

const call = (name: string, ...parameters: SynthCall['parameters']): SynthCall => ({ name, parameters });

const SPEC: SynthScriptedMap = {
  waypoints: ['Spawn'],
  objects: ['Warden'],
  areas: ['Ford'],
  owned: ['PlyrOne/riders'],
  sides: ['PlyrOne'],
  teams: ['riders'],
  slots: [
    [
      {
        group: 'Gate',
        children: [
          {
            script: 'Alarm',
            conditions: [
              [call('TEAM_INSIDE_AREA_PARTIALLY', text(TEAM, 'PlyrOne/riders'), text(AREA, 'Ford'))],
              [call('FLAG', text(FLAG, 'ready'), { type: BOOLEAN, text: '', int: 1 })],
            ],
            actions: [
              call('CREATE_REINFORCEMENT_TEAM', text(TEAM, 'riders'), text(WAYPOINT, 'Spawn')),
              call('SET_MILLISECOND_TIMER', text(COUNTER, 'wait'), { type: 1, text: '', real: 2.5 }),
              call('NAMED_DELETE', text(UNIT, 'Nobody')),
              call('SET_UNIT_REFERENCE', text(REFERENCE, 'Chosen'), text(UNIT, 'Warden')),
              call('NAMED_KILL', text(UNIT, 'Chosen')),
              call('NAMED_STOP', text(UNIT, '<This Unit>')),
              call('MADE_UP_CALL', { coord: [1, 2, 3] }),
            ],
            actionsFalse: [call('ENABLE_SCRIPT', text(SCRIPT, 'Later'))],
          },
          {
            script: 'Later',
            conditions: [[call('TIMER_EXPIRED', text(COUNTER, 'never'))]],
            actions: [call('DISABLE_SCRIPT', text(SCRIPT, 'Gone'))],
          },
          { script: 'Empty', actions: [call('NAMED_KILL', text(UNIT, ''))] },
        ],
      },
    ],
  ],
};

const read = (spec = SPEC): MapFile => parseMap(buildScriptedMap(spec));

const toSource = (map: MapFile): ScriptMapSource => ({
  scripts: map.scripts,
  sides: map.sides.map((side) => side.entries),
  teams: map.teams.map((team) => team.entries),
  objects: map.objects.map((object) => ({ properties: object.properties.entries })),
  triggerAreas: map.triggerAreas,
  cameras: listNamedCameras(map),
});

const NOTHING: ScriptFacts = { sets: [], starts: [], names: [] };

const index = (spec = SPEC, facts: { library: ScriptFacts; isPartial: boolean } = { library: NOTHING, isPartial: false }): ScriptIndex =>
  indexScripts(toSource(read(spec)), facts);

const messages = (found: ScriptIndex): string[] => found.problems.map((problem) => problem.message);

suite('map scripts', () => {
  test('the reader keeps every stored field, so the script lists write back byte for byte', () => {
    const map = read({
      ...SPEC,
      slots: [
        ...SPEC.slots,
        [
          {
            script: 'Old',
            conditions: [[{ ...call('FLAG', text(FLAG, 'a'), { type: BOOLEAN, text: '', int: -1, real: 0.5 }), version: 4 }]],
            actions: [{ ...call('NO_OP'), version: 2 }],
          },
        ],
      ],
    });
    const chunk = findChunk(map.chunks, 'PlayerScriptsList')!;

    assert.deepStrictEqual(encodeScriptLists(map), map.body.slice(chunk.start, chunk.end));
  });

  test('a call shows its values by kind, a team without its owner', () => {
    const [alarm] = index().entries.filter((entry) => entry.node.name === 'Alarm');
    const shown = alarm.lines.map((line) => line.text);

    assert.strictEqual(shown[0], 'Team riders is partly inside Ford');
    assert.strictEqual(shown[1], 'Flag ready is true');
    assert.strictEqual(shown[3], 'Start timer wait: 2.5 seconds');
    assert.strictEqual(listScriptValues(alarm.lines[0].call)[0].raw, 'PlyrOne/riders');
  });

  test('a call with no sentence reads by its tidied name', () => {
    assert.strictEqual(toCallName('TEAM_STAND_GROUND'), 'Team stand ground');
    assert.strictEqual(index().entries[1].lines.at(-2)!.text, 'Made up call: (1, 2, 3)');
  });

  test('a script reads as one sentence with its or groups and its otherwise', () => {
    const later = index().entries.find((entry) => entry.node.name === 'Later')!;
    const alarm = index().entries.find((entry) => entry.node.name === 'Alarm')!;

    assert.strictEqual(toSentenceText(describeScriptNode(later.node)), 'Whenever Timer never has run out → Switch off script Gone');
    assert.ok(toSentenceText(describeScriptNode(alarm.node)).startsWith('Whenever Team riders is partly inside Ford, or Flag ready is true → '));
    assert.ok(toSentenceText(describeScriptNode(alarm.node)).endsWith('. Otherwise: Switch on script Later'));
  });

  test('problems name what is missing, empty or never set, and nothing a script creates', () => {
    const found = messages(index());

    assert.ok(found.includes('No unit is named "Nobody"'));
    assert.ok(found.includes('A name is left empty'));
    assert.ok(found.includes('The timer "never" is never set'));
    assert.ok(found.includes('The flag "ready" is never set'));
    assert.ok(found.includes('There is no script or group "Gone"'));
    assert.ok(!found.some((message) => message.includes('Chosen') || message.includes('This Unit') || message.includes('riders') || message.includes('Spawn')));
    assert.ok(index().problems.some((problem) => problem.code === 'neverTrue'));
  });

  test('a library map, or one whose library cannot be read, misses nothing', () => {
    const found = messages(index(SPEC, { library: NOTHING, isPartial: true }));

    assert.ok(found.includes('A name is left empty'));
    assert.ok(!found.some((message) => message.includes('Nobody') || message.includes('never set')));
    assert.ok(isLibraryMap('libraries/ai_one/ai_one.map'));
    assert.ok(isLibraryMap('maps\\lib_end\\lib_end.map'));
    assert.ok(!isLibraryMap('maps/map mp one/map mp one.map'));
  });

  test('what a linked library sets and names counts', () => {
    const library = collectScriptFacts([
      { side: 'PlyrOne', nodes: read({ slots: [[{ script: 'Lib', actions: [call('SET_FLAG', text(FLAG, 'ready'), text(BOOLEAN, ''))] }]] }).scripts[0] },
    ]);
    const found = messages(index(SPEC, { library: { ...library, names: ['Nobody'] }, isPartial: false }));

    assert.ok(!found.some((message) => message.includes('ready') || message.includes('Nobody')));
  });

  test('uses are found by side, and a search meets names, lines and values', () => {
    const found = index();
    const later = found.entries.find((entry) => entry.node.name === 'Later')!;

    assert.deepStrictEqual(
      found.uses.get('script:Later')!.map((use) => use.access),
      ['switchesOn'],
    );
    assert.deepStrictEqual(
      listUsedNames(later).map((used) => used.name),
      ['Later', 'never', 'Gone'],
    );
    assert.ok(matchesSearch(later, ['gate', 'timer_expired', 'never']));
    assert.ok(!matchesSearch(later, ['ford']));
  });

  test('the things a script names are found on the map, with the moves it orders', () => {
    const map = read();
    const source = toSource(map);
    const alarm = indexScripts(source).entries.find((entry) => entry.node.name === 'Alarm')!;
    const { items, arrows } = listScriptItems(alarm, createScriptItemFinder({ objects: map.objects.map((object) => ({ ...object, properties: object.properties.entries })), triggerAreas: map.triggerAreas }));

    assert.deepStrictEqual(
      items.map((item) => `${item.kind} ${item.name} ${item.lines.length}`),
      ['team riders 2', 'area Ford 1', 'waypoint Spawn 1', 'unit Warden 1'],
    );
    assert.strictEqual(arrows.length, 1);
  });

  test('the help file reads by call name, its placeholder help dropped', () => {
    const ini = ['ScriptAction', '  InternalName = "MADE_UP";', '  UIName = "Group/Do it";', '  HelpText="No Help."', 'End', 'ScriptCondition', '  InternalName = "OTHER";', '  HelpText = "Means something."', 'End'].join('\r\n');

    assert.deepStrictEqual(readScriptHelp(ini), { MADE_UP: { title: 'Group/Do it', help: '', parts: ['action'] }, OTHER: { title: '', help: 'Means something.', parts: ['condition'] } });
  });
});
