import * as assert from 'assert';
import {
  planFieldEdit,
  planObjectBlockEdit,
  readObjectBlockAction,
} from '../../game/objects/objectBlockEdits';
import type { ObjectBlockAction } from '../../game/objects/objectBlockEdits';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { findSageIniProblems } from '../../formats/ini/sageIniProblems';
import { loadSageIniSchema } from './loadSageIniSchema';

const schema = loadSageIniSchema();

const LINES = [
  '; units',
  'Object TestUnit',
  '\tKindOf = INFANTRY ; kinds',
  '\tMaxSimultaneousOfType = 2',
  '',
  '\t; the body',
  '\tBody = ActiveBody ModuleTag_Body',
  '\t\tMaxHealth = 300',
  '\tEnd',
  '',
  '\t; healing',
  '\t; second line',
  '\tBehavior = AutoHealBehavior ModuleTag_Heal',
  '\t\tStartsActive = Yes',
  '\tEnd',
  '\tBehavior = AutoHealBehavior ModuleTag_AutoHealBehavior',
  '\tEnd',
  'End',
];

const plan = (
  action: ObjectBlockAction,
  lines = LINES,
  seen = { startLine: 1, lines: LINES.slice(1) },
) => planObjectBlockEdit(lines, parseSageIni(lines, schema), seen, action);

const run = (action: ObjectBlockAction, lines = LINES) => {
  const planned = plan(action, lines, { startLine: 1, lines: lines.slice(1) });

  assert.strictEqual(planned.kind, 'edit', JSON.stringify(planned));

  const out = [...lines];

  if (planned.kind === 'edit') {
    out.splice(planned.edit.line, planned.edit.remove, ...planned.edit.insert);
  }
  return out;
};

suite('Object block edits', () => {
  test('a new value replaces only the values, keeping indentation and the comment', () => {
    assert.deepStrictEqual(
      run({ kind: 'setField', line: 2, value: 'INFANTRY HERO' })[2],
      '\tKindOf = INFANTRY HERO ; kinds',
    );
  });

  test('a block moves with the comment lines directly above it, and moving back restores the text', () => {
    const moved = run({ kind: 'moveBlock', line: 12, direction: 'up' });

    assert.deepStrictEqual(moved.slice(5, 15), [
      '\t; healing',
      '\t; second line',
      '\tBehavior = AutoHealBehavior ModuleTag_Heal',
      '\t\tStartsActive = Yes',
      '\tEnd',
      '',
      '\t; the body',
      '\tBody = ActiveBody ModuleTag_Body',
      '\t\tMaxHealth = 300',
      '\tEnd',
    ]);
    assert.deepStrictEqual(run({ kind: 'moveBlock', line: 7, direction: 'down' }, moved), LINES);
  });

  test('a removed block takes its comment lines and nothing else', () => {
    assert.deepStrictEqual(run({ kind: 'removeBlock', line: 12 }), [
      ...LINES.slice(0, 10),
      ...LINES.slice(15),
    ]);
  });

  test('a new module gets an unused tag after the last of its slot, indented as its siblings', () => {
    assert.deepStrictEqual(
      run({ kind: 'addModule', slot: 'behavior', moduleType: 'AutoHealBehavior' }).slice(15, 20),
      [
        '\tBehavior = AutoHealBehavior ModuleTag_AutoHealBehavior',
        '\tEnd',
        '\tBehavior = AutoHealBehavior ModuleTag_AutoHealBehavior_2',
        '\tEnd',
        'End',
      ],
    );
  });

  test('every kind of edit leaves a text the parser reads with no new problem', () => {
    const before = findSageIniProblems(parseSageIni(LINES, schema), schema).length;
    const actions: ObjectBlockAction[] = [
      { kind: 'setField', line: 7, value: '450' },
      { kind: 'addField', block: 6, keyword: 'InitialHealth', value: '200' },
      { kind: 'addField', block: 1, keyword: 'VisionRange', value: '150' },
      { kind: 'removeField', line: 13 },
      { kind: 'addModule', slot: 'Draw', moduleType: 'W3DScriptedModelDraw' },
      { kind: 'removeBlock', line: 6 },
      { kind: 'moveBlock', line: 15, direction: 'up' },
    ];

    for (const action of actions) {
      const after = run(action);

      assert.strictEqual(
        findSageIniProblems(parseSageIni(after, schema), schema).length,
        before,
        `${action.kind}:\n${after.join('\n')}`,
      );
    }
  });

  test('an edit asked of lines that have changed since is refused as stale', () => {
    const changed = ['', ...LINES];

    assert.strictEqual(plan({ kind: 'removeField', line: 3 }, changed).kind, 'stale');
  });

  test('a numbered field the schema offers, as a CommandSet slot, is added', () => {
    const lines = ['CommandSet TestCommandSet', '  1 = Command_A', 'End'];
    const parsed = parseSageIni(lines, schema);
    const planned = planFieldEdit(lines, parsed, parsed.blocks, { kind: 'addField', block: 0, keyword: '2', value: 'Command_B' });

    assert.deepStrictEqual(planned, { kind: 'edit', edit: { line: 2, remove: 0, insert: ['  2 = Command_B'] } });
  });

  test('a value that would end the line or open a comment is refused', () => {
    assert.deepStrictEqual(
      ['300 ; x', '300\nEnd', ' '].map((value) => plan({ kind: 'setField', line: 7, value }).kind),
      ['refused', 'refused', 'refused'],
    );
  });

  test('a page message that is not a well-formed action is not read as one', () => {
    assert.deepStrictEqual(
      [
        { kind: 'moveBlock', line: 3, direction: 'up' },
        { kind: 'moveBlock', line: 3, direction: 'sideways' },
        { kind: 'toString' },
        { kind: 'removeField', line: -1 },
      ].map((message) => readObjectBlockAction(message) !== undefined),
      [true, false, false, false],
    );
  });
});
