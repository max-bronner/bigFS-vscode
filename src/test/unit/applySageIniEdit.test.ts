import * as assert from 'assert';
import { formatUnifiedDiff } from '../../core/formatUnifiedDiff';
import { appendSageIniDefinition, applySageIniEdit } from '../../formats/ini/applySageIniEdit';
import type { SageIniEdit } from '../../formats/ini/applySageIniEdit';
import { loadSageIniSchema } from './loadSageIniSchema';

const OBJECT = [
  'Object Spearman',
  '  DisplayName = OBJECT:Spearman ; shown name',
  '  BuildCost = 100',
  '  WeaponSet',
  '    Conditions = None',
  '    Weapon = PRIMARY SpearThrust',
  '    Weapon = SECONDARY SpearThrow',
  '  End',
  '  Body = ActiveBody ModuleTag_Body',
  '    MaxHealth = 150',
  '  End',
  '  Behavior = AutoHealBehavior ModuleTag_Heal',
  '    HealingAmount = 2',
  '  End',
  '  Behavior = PhysicsBehavior ModuleTag_Physics',
  '  End',
  'End',
  '',
  'Weapon SpearThrust',
  '  AttackRange = 20',
  'End',
];

const schema = loadSageIniSchema();

const edit = (change: SageIniEdit, lines = OBJECT, address = { keyword: 'Object', name: 'spearman' }) => {
  const result = applySageIniEdit(lines, schema, address, change);

  assert.ok('lines' in result, 'problem' in result ? result.problem : '');
  return result.lines;
};

const refuse = (change: SageIniEdit) => {
  const result = applySageIniEdit(OBJECT, schema, { keyword: 'Object', name: 'Spearman' }, change);

  assert.ok('problem' in result, 'the edit applied');
  return result.problem;
};

suite('INI definition edits', () => {
  test('a field is set in place, keeping its comment, and a new field goes after the last field of its block', () => {
    const lines = edit({ action: 'setFields', fields: { DisplayName: 'OBJECT:Hoplite', BuildCost: '120', CommandSet: 'SpearmanCommandSet' } });

    assert.strictEqual(lines[1], '  DisplayName = OBJECT:Hoplite ; shown name');
    assert.strictEqual(lines[2], '  BuildCost = 120');
    assert.strictEqual(lines[3], '  CommandSet = SpearmanCommandSet');
    assert.strictEqual(lines.length, OBJECT.length + 1);
  });

  test('a path names a module by slot, by tag alone, by module type, or the nth block of a keyword', () => {
    assert.strictEqual(edit({ action: 'setFields', path: 'Body', fields: { MaxHealth: '300' } })[9], '    MaxHealth = 300');
    assert.strictEqual(edit({ action: 'setFields', path: 'ModuleTag_Heal', fields: { HealingAmount: '5' } })[12], '    HealingAmount = 5');
    assert.strictEqual(edit({ action: 'setFields', path: 'Behavior AutoHealBehavior', fields: { HealingAmount: '6' } })[12], '    HealingAmount = 6');
    assert.strictEqual(edit({ action: 'removeBlock', path: 'Behavior[2]' }).includes('  Behavior = PhysicsBehavior ModuleTag_Physics'), false);
  });

  test('an ambiguous or missing block is refused, naming the blocks there are', () => {
    assert.match(refuse({ action: 'removeBlock', path: 'Behavior' }), /"Behavior" matches 2 blocks inside Object Spearman: Behavior AutoHealBehavior ModuleTag_Heal; Behavior PhysicsBehavior ModuleTag_Physics/);
    assert.match(refuse({ action: 'setFields', path: 'Draw', fields: { X: '1' } }), /No block "Draw" inside Object Spearman\. Its blocks: WeaponSet; Body ActiveBody ModuleTag_Body;/);
    assert.match(refuse({ action: 'removeFields', fields: ['ArmorSet'] }), /No field ArmorSet is written inside Object Spearman; its fields: DisplayName, BuildCost/);
    assert.deepStrictEqual(applySageIniEdit(OBJECT, schema, { keyword: 'Object', name: 'Nobody' }, { action: 'removeDefinition' }), {
      problem: 'No Object Nobody is written in this file.',
    });
  });

  test('a field written several times is set and removed by its first value', () => {
    const set = edit({ action: 'setFields', path: 'WeaponSet', fields: { Weapon: 'SECONDARY SpearVolley' } });

    assert.deepStrictEqual(set.slice(5, 7), ['    Weapon = PRIMARY SpearThrust', '    Weapon = SECONDARY SpearVolley']);

    const removed = edit({ action: 'removeFields', path: 'WeaponSet', fields: ['Weapon SECONDARY'] });

    assert.deepStrictEqual(removed.slice(4, 7), ['    Conditions = None', '    Weapon = PRIMARY SpearThrust', '  End']);
  });

  test('a block is added before End and replaced, its text fitted to the indentation there', () => {
    const added = edit({ action: 'addBlock', text: 'Behavior = SlowDeathBehavior ModuleTag_Death\n  DestructionDelay = 100\nEnd' });

    assert.deepStrictEqual(added.slice(16, 20), ['  Behavior = SlowDeathBehavior ModuleTag_Death', '    DestructionDelay = 100', '  End', 'End']);

    const replaced = edit({ action: 'replaceBlock', path: 'Body', text: '    Body = ActiveBody ModuleTag_Body\n      MaxHealth = 400\n      InitialHealth = 400\n    End' });

    assert.deepStrictEqual(replaced.slice(8, 12), ['  Body = ActiveBody ModuleTag_Body', '    MaxHealth = 400', '    InitialHealth = 400', '  End']);
  });

  test('a definition is removed with the blank line after it, and one is appended after a blank line', () => {
    assert.deepStrictEqual(edit({ action: 'removeDefinition' }), OBJECT.slice(18));
    assert.deepStrictEqual(appendSageIniDefinition(['Weapon A', 'End', '', ''], '  Weapon B\n    AttackRange = 5\n  End'), ['Weapon A', 'End', '', 'Weapon B', '  AttackRange = 5', 'End', '']);
  });

  test('a value that would add a line is refused', () => {
    assert.match(refuse({ action: 'setFields', fields: { BuildCost: '1\nKindOf = HERO' } }), /must be one line/);
  });
});

suite('Unified diff', () => {
  test('a change is shown as a hunk with two lines of context', () => {
    const before = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].join('\r\n');
    const after = ['a', 'b', 'c', 'D', 'e', 'f', 'g'].join('\n');

    assert.deepStrictEqual(formatUnifiedDiff(before, after), ['@@ -2,5 +2,5 @@', ' b', ' c', '-d', '+D', ' e', ' f']);
    assert.deepStrictEqual(formatUnifiedDiff(before, before), []);
  });

  test('a new file is all added lines, and a long diff is cut with a count', () => {
    assert.deepStrictEqual(formatUnifiedDiff('', 'x\ny'), ['@@ -0,0 +1,2 @@', '+x', '+y']);

    const long = formatUnifiedDiff('', Array.from({ length: 100 }, (_, at) => `line ${at}`).join('\n'), { maxLines: 10 });

    assert.strictEqual(long.length, 11);
    assert.strictEqual(long[10], '… 91 more diff lines not shown');
  });
});
