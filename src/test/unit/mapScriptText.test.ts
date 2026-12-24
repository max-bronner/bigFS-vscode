import * as assert from 'node:assert';
import type { MapScriptCall, MapScriptNode, MapScriptParameter } from '../../formats/map/mapFile';
import { applyMapEdit } from '../../formats/map/mapEdit';
import { parseMap, writeMap } from '../../formats/map/mapFile';
import { applyScriptEdits } from '../../formats/map/mapScriptEdit';
import { writeScriptNode, createNameLookup } from '../../formats/map/mapScriptCodec';
import { buildCallCatalogue, createCall, type CallPart, type ScriptVersions } from '../../game/mapScripts/callCatalogue';
import { createScript, type ScriptOfKind } from '../../game/mapScripts/editScripts';
import { buildScriptNodes, toScriptTextEdits } from '../../game/mapScripts/buildScriptText';
import { formatScriptText } from '../../game/mapScripts/formatScriptText';
import { listCallTypes, printScriptText } from '../../game/mapScripts/printScriptText';
import { findTextContext, listTextNames, listVariableRenameEdits } from '../../game/mapScripts/readScriptTextNames';
import { parseScriptSyntax } from '../../game/mapScripts/scriptTextSyntax';
import { buildScriptedMap, text } from './mapScriptSynth';

const versions: ScriptVersions = { condition: 6, action: 3, script: 4, group: 3, or: 1 };
const catalogue = buildCallCatalogue({});
const types = listCallTypes(catalogue);

const call = (part: CallPart, name: string, ...values: Partial<MapScriptParameter>[]): MapScriptCall => {
  const entry = catalogue.find((item) => item.part === part && item.name === name)!;
  const made = createCall(entry, versions);
  const record = made.record!;

  return { ...made, record: { ...record, values: record.values.map((value, at) => ({ ...value, ...values[at] })) } };
};

const script = (name: string, parts: Partial<ScriptOfKind> = {}): ScriptOfKind => ({ ...createScript(name, versions), ...parts });

const group = (name: string, children: MapScriptNode[]): MapScriptNode => ({ kind: 'group', name, active: false, activeAt: 3, subroutine: false, children, record: { version: 3 } });

const sample = (): MapScriptNode[] => [
  script('Gate alarm', {
    comment: 'Ambush at the east road.\r\n\r\nTwice. ',
    conditionComment: 'When',
    actionComment: 'Then',
    difficulties: ['hard'],
    delaySeconds: 5,
    conditions: [
      [call('condition', 'TEAM_INSIDE_AREA_PARTIALLY', { text: 'Riders' }, { text: 'Gate' }, { int: 3 })],
      [],
      [call('condition', 'FLAG', { text: 'Seen' }, { int: 1 })],
    ],
    actions: [call('action', 'SET_FLAG', { text: 'Seen' }, { int: 0 }), call('action', 'SET_MILLISECOND_TIMER', { text: 'Wave "1"' }, { real: Math.fround(2.5) })],
    actionsFalse: [{ ...call('action', 'SET_FLAG', { text: 'Seen' }, { int: 1 }), enabled: false }],
    record: { version: 4, orVersions: [1, 1, 1] },
  }),
  group('Waves', [script('Second wave', { active: false, oneShot: false })]),
];

const withTrailer = (made: MapScriptCall, trailer: number[]): MapScriptCall => ({ ...made, record: { ...made.record!, trailer } });

const context = (originals: MapScriptNode[]) => ({ catalogue, originals, lists: [originals], versions });

const build = (text: string, originals: MapScriptNode[]) => buildScriptNodes(parseScriptSyntax(text), context(originals));

const errors = (text: string, originals: MapScriptNode[] = []) => build(text, originals).problems.filter((problem) => problem.severity === 'error');

suite('map script text', () => {
  test('reads back what it prints, giving the same nodes and no edits', () => {
    const nodes = sample();
    const text = printScriptText(nodes, types, ['Anna']);
    const built = build(text, nodes);

    assert.deepStrictEqual(built.problems, []);
    assert.strictEqual(built.nodes[0], nodes[0]);
    assert.strictEqual(built.nodes[1], nodes[1]);
    assert.deepStrictEqual(toScriptTextEdits([0], nodes, built.nodes), []);
    assert.match(text, /^\/\/ Anna\n\n\/\/ Ambush at the east road\.\n\/\/\n\/\/ Twice\. \nscript "Gate alarm" once difficulty hard every 5s\n/);
    assert.match(text, /\n {2}or nothing\n/);
    assert.match(text, /SET_MILLISECOND_TIMER\("Wave \\"1\\"", 2\.5\)/);
    assert.match(text, /\ngroup "Waves" off \{\n {2}script "Second wave" off\n/);
  });

  test('writes a value its plain form cannot say with every field', () => {
    const odd = script('Odd', { actions: [call('action', 'SET_FLAG', { text: 'A', int: 7 }, { int: 5 })] });
    const text = printScriptText([odd], types);

    assert.match(text, /SET_FLAG\(\{ type: 5, int: 7, text: "A" \}, \{ type: 8, int: 5 \}\)/);
    assert.strictEqual(build(text, [odd]).nodes[0], odd);
  });

  test('changes one value and keeps everything else of the script and its neighbours', () => {
    const nodes = sample();
    const text = printScriptText(nodes, types).replace('"Gate", any', '"Yard", any');
    const built = build(text, nodes);
    const changed = built.nodes[0] as ScriptOfKind;
    const before = nodes[0] as ScriptOfKind;

    assert.strictEqual(changed.conditions[0][0].record!.values[1].text, 'Yard');
    assert.strictEqual(changed.conditions[0][0].record!.ordinal, before.conditions[0][0].record!.ordinal);
    assert.strictEqual(changed.actions[0], before.actions[0]);
    assert.strictEqual(changed.comment, before.comment);
    assert.strictEqual(built.nodes[1], nodes[1]);
    assert.deepStrictEqual(
      toScriptTextEdits([0], nodes, built.nodes).map((edit) => edit.kind),
      ['scriptSet'],
    );
  });

  test('stores off and not in the bytes after a line', () => {
    const nodes = [script('S')];
    const built = build(printScriptText(nodes, types).replace('when CONDITION_TRUE', 'when not off CONDITION_TRUE'), nodes);
    const made = (built.nodes[0] as ScriptOfKind).conditions[0][0];

    assert.deepStrictEqual(made.record!.trailer, [0, 0, 0, 0, 1, 0, 0, 0]);
    assert.match(printScriptText(built.nodes, types), /when off not CONDITION_TRUE\(\)/);
    assert.deepStrictEqual(build(printScriptText(built.nodes, types), [script('S', { conditions: [[withTrailer(made, made.record!.trailer)]] })]).problems, []);
  });

  test('inserts, deletes and moves without rewriting what stays', () => {
    const nodes: MapScriptNode[] = [script('A'), script('B'), script('C'), group('G', [script('D')])];
    const [a, b, c, g] = printScriptText(nodes, types).split('\n\n');
    const text = [c, a, 'script "New" once\n  when CONDITION_TRUE()', g.replace('"D"', '"D2"'), ''].join('\n\n');
    const built = build(text, nodes);
    const edits = toScriptTextEdits([0], nodes, built.nodes);

    assert.ok(b.includes('"B"'));
    assert.deepStrictEqual(applyScriptEdits([nodes], edits)[0].map((node) => node.name), ['C', 'A', 'New', 'G']);
    assert.deepStrictEqual(edits.map((edit) => edit.kind).sort(), ['scriptDelete', 'scriptInsert', 'scriptMove', 'scriptSet']);
    assert.strictEqual(built.nodes[0], nodes[2]);
    assert.strictEqual(built.nodes[1], nodes[0]);
  });

  test('reports what keeps a text from being applied, at its place', () => {
    const [unknown] = errors('script "A" once\n  when NO_SUCH_CALL()');
    const [count] = errors('script "A" once\n  then SET_FLAG("x")');
    const [kind] = errors('script "A" once\n  then SET_FLAG("x", 4)');
    const [part] = errors('script "A" once\n  when SET_FLAG("x", true)');
    const [open] = errors('group "G" {\n  script "A"');

    assert.strictEqual(unknown.line, 1);
    assert.match(count.message, /takes 2 values, not 1/);
    assert.deepStrictEqual([kind.line, kind.start], [1, 21]);
    assert.match(part.message, /is an action/);
    assert.match(open.message, /not closed/);
  });

  test('lays a text out without losing a comment or a value', () => {
    const text = 'group "G"{\n// about\nscript   "A" once\n\n\n when   CONDITION_TRUE ( )\n  then SET_FLAG ( "x" ,true )   // note\n }';
    const formatted = formatScriptText(text);

    assert.strictEqual(formatted, 'group "G" {\n  // about\n  script "A" once\n\n    when CONDITION_TRUE()\n    then SET_FLAG("x", true)  // note\n}\n');
    assert.strictEqual(formatScriptText(formatted), formatted);
  });

  test('says what may be typed at a place', () => {
    const lines = ['script "A" once', '  when FLAG("a, b", ', '  then ', '  '];

    assert.deepStrictEqual(findTextContext(lines, 1, lines[1].length), { kind: 'argument', part: 'condition', call: 'FLAG', index: 1, isInString: false });
    assert.deepStrictEqual(findTextContext(lines, 2, 7), { kind: 'call', part: 'action' });
    assert.deepStrictEqual(findTextContext(lines, 3, 2), { kind: 'start', inScript: true, part: 'action' });
  });

  test('finds every place a flag is named and renames it in the scripts', () => {
    const nodes = sample();
    const names = listTextNames(parseScriptSyntax(printScriptText(nodes, types)), 'Anna', types);
    const flags = names.filter((name) => name.key === 'flag:Anna/Seen');

    assert.strictEqual(flags.length, 3);
    assert.strictEqual(flags.filter((name) => name.isDefinition).length, 2);

    const [edit, other] = listVariableRenameEdits([nodes], ['Anna'], 'flag:Anna/Seen', 'Spotted');

    assert.strictEqual(other, undefined);
    assert.ok(edit.kind === 'scriptSet');
    assert.match(printScriptText([edit.node], types), /FLAG\("Spotted", true\)[\s\S]*SET_FLAG\("Spotted", false\)/);
  });

  test('saves an edited text into a map, the other scripts byte for byte', () => {
    const map = parseMap(
      buildScriptedMap({
        sides: ['Anna'],
        slots: [
          [
            { script: 'Open', actions: [{ name: 'SET_FLAG', parameters: [text(5, 'Opened'), { type: 8, text: '', int: 1 }] }] },
            { group: 'Gate', children: [{ script: 'Caller', actions: [{ name: 'CALL_SUBROUTINE', parameters: [text(13, 'Open')] }] }] },
          ],
        ],
      }),
    );
    const list = map.scripts[0];
    const written = printScriptText(list, types).replace('SET_FLAG("Opened", true)', 'SET_FLAG("Opened", false)');
    const built = buildScriptNodes(parseScriptSyntax(written), { catalogue, originals: list, lists: map.scripts, versions });
    const after = parseMap(writeMap(applyMapEdit(map, { kind: 'batch', edits: toScriptTextEdits([0], list, built.nodes) })));
    const bytes = (of: typeof map, at: number) => [...writeScriptNode(of.names, createNameLookup(of.names), of.scripts[0][at])];

    assert.deepStrictEqual(errors(written, list), []);
    assert.match(printScriptText(after.scripts[0], types), /SET_FLAG\("Opened", false\)/);
    assert.deepStrictEqual(bytes(after, 1), bytes(map, 1));
    assert.notDeepStrictEqual(bytes(after, 0), bytes(map, 0));
  });
});
