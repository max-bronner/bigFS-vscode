import * as assert from 'assert';
import {
  listBlockTree,
  planBlockContentEdit,
  planFieldEdit,
  planObjectBlockEdit,
  readObjectBlockAction,
} from '../../game/objects/objectBlockEdits';
import type { BlockContentAction, ObjectBlockAction } from '../../game/objects/objectBlockEdits';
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
        { kind: 'placeNestedBlock', line: 3, sibling: 8, side: 'after' },
        { kind: 'placeNestedBlock', line: 3, sibling: 8, side: 'over' },
      ].map((message) => readObjectBlockAction(message) !== undefined),
      [true, false, false, false, true, false],
    );
  });
});

const FX_LIST = [
  'FXList TestBurst',
  '  ; the flash first',
  '  LightPulse',
  '    Color = R:255 G:128 B:0',
  '  End',
  '',
  '  ParticleSystem',
  '    Name = TestSparks',
  '  End',
  '',
  '  Sound',
  '    Name = TestBang',
  '  End',
  'End',
];

const SYSTEM = [
  'FXParticleSystem TestSparks',
  '  System',
  '    Lifetime = 10 10',
  '  End',
  '  Color = DefaultColor',
  '    Color1 = R:255 G:255 B:255 0',
  '  End',
  'End',
];

const runContent = (lines: string[], action: BlockContentAction) => {
  const parsed = parseSageIni(lines, schema);
  const planned = planBlockContentEdit(lines, parsed, listBlockTree(parsed.blocks[0]), action);

  assert.strictEqual(planned.kind, 'edit', JSON.stringify(planned));

  const out = [...lines];

  if (planned.kind === 'edit') {
    out.splice(planned.edit.line, planned.edit.remove, ...planned.edit.insert);
  }
  return out;
};

suite('Nested block edits', () => {
  test('a nugget moves down past the next one with its comment, the blank lines between them staying put', () => {
    assert.deepStrictEqual(runContent(FX_LIST, { kind: 'moveNestedBlock', line: 2, direction: 'down' }), [
      'FXList TestBurst',
      '  ParticleSystem',
      '    Name = TestSparks',
      '  End',
      '',
      '  ; the flash first',
      '  LightPulse',
      '    Color = R:255 G:128 B:0',
      '  End',
      '',
      '  Sound',
      '    Name = TestBang',
      '  End',
      'End',
    ]);
  });

  test('a nugget placed before the first one runs first, and one placed after the last runs last', () => {
    const first = runContent(FX_LIST, { kind: 'placeNestedBlock', line: 10, sibling: 2, side: 'before' });
    const last = runContent(FX_LIST, { kind: 'placeNestedBlock', line: 2, sibling: 10, side: 'after' });
    const keywords = (lines: string[]) => listBlockTree(parseSageIni(lines, schema).blocks[0])[0].children.map((child) => child.keyword);

    assert.deepStrictEqual(
      [keywords(first), keywords(last), first.length, last.length],
      [['Sound', 'LightPulse', 'ParticleSystem'], ['ParticleSystem', 'Sound', 'LightPulse'], FX_LIST.length, FX_LIST.length],
    );
    assert.deepStrictEqual(first.slice(1, 4), ['  Sound', '    Name = TestBang', '  End']);
    assert.deepStrictEqual(last.slice(-5), ['  ; the flash first', '  LightPulse', '    Color = R:255 G:128 B:0', '  End', 'End']);
  });

  test('gaps of unequal size: a move by one keeps the gap between the two blocks, a longer move shifts each gap one place', () => {
    const uneven = ['FXList TestBurst', '  LightPulse', '  End', '', '', '  ParticleSystem', '  End', '  Sound', '  End', 'End'];

    assert.deepStrictEqual(runContent(uneven, { kind: 'moveNestedBlock', line: 7, direction: 'up' }), [
      'FXList TestBurst', '  LightPulse', '  End', '', '', '  Sound', '  End', '  ParticleSystem', '  End', 'End',
    ]);
    assert.deepStrictEqual(runContent(uneven, { kind: 'placeNestedBlock', line: 7, sibling: 1, side: 'before' }), [
      'FXList TestBurst', '  Sound', '  End', '  LightPulse', '  End', '', '', '  ParticleSystem', '  End', 'End',
    ]);
    assert.deepStrictEqual(runContent(uneven, { kind: 'placeNestedBlock', line: 1, sibling: 7, side: 'after' }), [
      'FXList TestBurst', '  ParticleSystem', '  End', '  Sound', '  End', '', '', '  LightPulse', '  End', 'End',
    ]);
  });

  test('a move past either end, or onto the place the block is in, is refused', () => {
    const parsed = parseSageIni(FX_LIST, schema);
    const cards = listBlockTree(parsed.blocks[0]);

    assert.deepStrictEqual(
      (
        [
          { kind: 'moveNestedBlock', line: 2, direction: 'up' },
          { kind: 'moveNestedBlock', line: 10, direction: 'down' },
          { kind: 'placeNestedBlock', line: 2, sibling: 6, side: 'before' },
          { kind: 'placeNestedBlock', line: 3, sibling: 6, side: 'before' },
        ] as const
      ).map((action) => planBlockContentEdit(FX_LIST, parsed, cards, action).kind),
      ['refused', 'refused', 'refused', 'refused'],
    );
  });

  test('a ParticleSystem nugget is added after the last of its kind and removed with nothing else', () => {
    const added = runContent(FX_LIST, { kind: 'addNestedBlock', block: 0, keyword: 'ParticleSystem' });

    assert.deepStrictEqual(added.slice(6, 11), ['  ParticleSystem', '    Name = TestSparks', '  End', '  ParticleSystem', '  End']);
    assert.deepStrictEqual(runContent(added, { kind: 'removeNestedBlock', line: 9 }), FX_LIST);
  });

  test('a particle system module is added with its kind written as its value and removed again', () => {
    const added = runContent(SYSTEM, { kind: 'addNestedBlock', block: 0, keyword: 'Draw', value: 'DefaultDraw' });
    const blocks = parseSageIni(added, schema).blocks[0].children;

    assert.deepStrictEqual(added.slice(7, 9), ['  Draw = DefaultDraw', '  End']);
    assert.deepStrictEqual(blocks.map((block) => block.keyword), ['System', 'Color', 'Draw']);
    assert.deepStrictEqual(runContent(added, { kind: 'removeNestedBlock', line: 7 }), SYSTEM);
    assert.deepStrictEqual(runContent(SYSTEM, { kind: 'removeNestedBlock', line: 4 }), [...SYSTEM.slice(0, 4), 'End']);
  });
});
