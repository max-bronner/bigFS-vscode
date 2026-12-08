import * as assert from 'assert';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import type { LineEdit } from '../../core/lineEdit';
import {
  findBlockPath,
  planBlockDuplicate,
  planBlockPaste,
  planDefinitionDelete,
  planModuleTagRename,
  readPastedText,
} from '../../game/objects/planBlockPaste';
import { loadSageIniSchema } from './loadSageIniSchema';

const schema = loadSageIniSchema();

const UNIT = [
  'Object TestUnit',
  '  Side = Men',
  '  Body = ActiveBody ModuleTag_Body',
  '    MaxHealth = 100',
  '  End',
  '  Behavior = AIUpdateInterface ModuleTag_AI',
  '  End',
  '  Draw = W3DScriptedModelDraw ModuleTag_Draw',
  '    DefaultModelConditionState',
  '      Model = TestModel',
  '    End',
  '  End',
  'End',
  '',
  'ChildObject TestChild TestUnit',
  '  RemoveModule = ModuleTag_AI',
  'End',
];

const apply = (lines: readonly string[], edit: LineEdit | string) => {
  assert.notStrictEqual(typeof edit, 'string', String(edit));

  const { line, remove, insert } = edit as LineEdit;

  return [...lines.slice(0, line), ...insert, ...lines.slice(line + remove)];
};

const parse = (lines: string[]) => parseSageIni(lines, schema);

suite('planBlockPaste', () => {
  test('reads a module block pasted from another object as a block for inside an object, never as a definition', () => {
    const text = '\t\tBehavior = AIUpdateInterface ModuleTag_AI\r\n\t\t\tAutoAcquireEnemiesWhenIdle = Yes\r\n\t\tEnd\r\n';

    assert.strictEqual(readPastedText(text, schema).kind, 'refused');

    const read = readPastedText(text, schema, ['Object Elsewhere']);

    assert.strictEqual(read.kind, 'nested');
    assert.deepStrictEqual(read.kind === 'nested' && read.blocks.map((block) => [block.keyword, block.modules]), [
      ['Behavior', [{ line: 0, moduleType: 'AIUpdateInterface', moduleTag: 'ModuleTag_AI' }]],
    ]);
  });

  test('pastes a module after the last block of its slot, re-indented and with a tag the object does not use or inherit', () => {
    const parsed = parse(UNIT);
    const read = readPastedText('\t\tBehavior = AIUpdateInterface ModuleTag_AI\n\t\t\tAutoAcquireEnemiesWhenIdle = Yes\n\t\tEnd', schema, [UNIT[0]]);
    const blocks = read.kind === 'nested' ? read.blocks : [];
    const pasted = apply(UNIT, planBlockPaste(UNIT, parsed, parsed.blocks[0], blocks, new Set(['moduletag_ai', 'moduletag_aiupdateinterface'])));

    assert.deepStrictEqual(pasted.slice(5, 10), [
      '  Behavior = AIUpdateInterface ModuleTag_AI',
      '  End',
      '  Behavior = AIUpdateInterface ModuleTag_AIUpdateInterface_2',
      '    AutoAcquireEnemiesWhenIdle = Yes',
      '  End',
    ]);
  });

  test('reads a state pasted into a draw module inside the blocks around it, and refuses it where it does not belong', () => {
    const text = 'ModelConditionState = MOVING\n  Model = TestModelRun\nEnd';
    const draw = findBlockPath(parse(UNIT).blocks[0], 7)!;

    assert.strictEqual(readPastedText(text, schema, draw.map((block) => UNIT[block.startLine])).kind, 'nested');
    assert.strictEqual(readPastedText(text, schema, [UNIT[0]]).kind, 'refused');
  });

  test('reads a top-level block as a definition and refuses a field alone, a block cut short and an extra End with the reason', () => {
    const definition = readPastedText('Weapon TestSword\n  AttackRange = 10\nEnd', schema, [UNIT[0]]);
    const field = readPastedText('MaxHealth = 5', schema, [UNIT[0]]);
    const open = readPastedText('Weapon TestSword\n  AttackRange = 10', schema);
    const extra = readPastedText('Weapon TestSword\nEnd\nEnd', schema);

    assert.deepStrictEqual(
      [definition.kind, field.kind, open.kind, extra.kind],
      ['definitions', 'refused', 'refused', 'refused'],
    );
    assert.match(field.kind === 'refused' ? field.reason : '', /not inside a block|not a block/);
    assert.match(open.kind === 'refused' ? open.reason : '', /no End/);
  });

  test('duplicates a module right after itself with a fresh tag, and a state with no tag as written', () => {
    const parsed = parse(UNIT);
    const object = parsed.blocks[0];
    const taken = new Set(['moduletag_body', 'moduletag_ai', 'moduletag_draw']);
    const module = apply(UNIT, planBlockDuplicate(UNIT, object.children[1], taken));
    const state = apply(UNIT, planBlockDuplicate(UNIT, object.children[2].children[0], taken));

    assert.deepStrictEqual(module.slice(5, 9), [
      '  Behavior = AIUpdateInterface ModuleTag_AI',
      '  End',
      '  Behavior = AIUpdateInterface ModuleTag_AIUpdateInterface',
      '  End',
    ]);
    assert.deepStrictEqual(state.slice(8, 14), [
      '    DefaultModelConditionState',
      '      Model = TestModel',
      '    End',
      '    DefaultModelConditionState',
      '      Model = TestModel',
      '    End',
    ]);
  });

  test('deletes a definition with the comments over it and one blank line beside it', () => {
    const lines = ['Weapon A', 'End', '', '; the sword', 'Weapon B', 'End', '', 'Weapon C', 'End'];

    assert.deepStrictEqual(apply(lines, planDefinitionDelete(lines, parse(lines).blocks[1])), ['Weapon A', 'End', '', 'Weapon C', 'End']);
  });

  test('renames a module tag on its header and where a ChildObject built on the object removes it', () => {
    const parsed = parse(UNIT);
    const edits = planModuleTagRename(UNIT, parsed, parsed.blocks[0], 'ModuleTag_AI', 'ModuleTag_Brain', new Set(['moduletag_ai']));

    assert.ok(Array.isArray(edits));

    const renamed = (edits as LineEdit[]).reduce((lines, edit) => apply(lines, edit), UNIT);

    assert.deepStrictEqual([renamed[5], renamed[15]], ['  Behavior = AIUpdateInterface ModuleTag_Brain', '  RemoveModule = ModuleTag_Brain']);
    assert.strictEqual(typeof planModuleTagRename(UNIT, parsed, parsed.blocks[0], 'ModuleTag_AI', 'ModuleTag_Body', new Set(['moduletag_body'])), 'string');
  });
});
