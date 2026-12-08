import * as assert from 'assert';
import { describeSchemaFields, readBlockCard } from '../../game/objects/objectBlocks';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import type { SageBlock } from '../../formats/ini/sageIniParser';
import { loadSageIniSchema } from './loadSageIniSchema';

const schema = loadSageIniSchema();

const TEXT = `#define TEST_HEALTH 300

Object TestUnit
  KindOf = INFANTRY SELECTABLE
  CommandSet = TestCommandSet
  BuildCost = 100
  GeometryIsSmall = Yes ; small
  VoicePriority = 5
  #include "shared.inc"
  ArmorSet
    Conditions = HIDDEN
  End
  Body = ActiveBody ModuleTag_Body
    MaxHealth = TEST_HEALTH
    InitialHealth = 50%
  End
  Behavior = AutoHealBehavior ModuleTag_Heal
    StartsActive = Yes
    HealingAmount = 10
    Radius = 50
    UnitHealPulseFX = TEST_FX
  End
  Draw = W3DScriptedModelDraw ModuleTag_Draw
    DefaultModelConditionState
      Model = TestModel
    End
  End
End
`;

const read = () => {
  const lines = TEXT.split('\n');
  const parsed = parseSageIni(lines, schema);
  const object = parsed.blocks.find((block) => block.keyword === 'Object')!;
  const readCard = (block: SageBlock) =>
    readBlockCard(schema, parsed, lines, block, (name) => ({ TEST_HEALTH: '300', TEST_FX: 'FX_Heal' })[name]);

  return { own: readCard(object), blocks: object.children.map(readCard) };
};

suite('Object blocks', () => {
  test('one card per block written directly in the object, titled by slot, type and tag', () => {
    assert.deepStrictEqual(
      read().blocks.map((card) => card.title),
      [
        'ArmorSet',
        'Body · ActiveBody · ModuleTag_Body',
        'Behavior · AutoHealBehavior · ModuleTag_Heal',
        'Draw · W3DScriptedModelDraw · ModuleTag_Draw',
      ],
    );
  });

  test('a field gets a typed control only when the schema types it plainly and the value fits', () => {
    const blocks = read();
    const kinds = [blocks.own, ...blocks.blocks].flatMap((card) =>
      card.fields.map((field) => [field.keyword, field.value, field.input.kind]),
    );

    assert.deepStrictEqual(kinds, [
      ['KindOf', 'INFANTRY SELECTABLE', 'flags'],
      ['CommandSet', 'TestCommandSet', 'reference'],
      ['BuildCost', '100', 'text'],
      ['GeometryIsSmall', 'Yes', 'bool'],
      ['VoicePriority', '5', 'number'],
      ['Conditions', 'HIDDEN', 'enum'],
      ['MaxHealth', 'TEST_HEALTH', 'text'],
      ['InitialHealth', '50%', 'percent'],
      ['StartsActive', 'Yes', 'bool'],
      ['HealingAmount', '10', 'text'],
      ['Radius', '50', 'number'],
      ['UnitHealPulseFX', 'TEST_FX', 'text'],
    ]);
  });

  test('a macro value carries what it stands for', () => {
    assert.strictEqual(read().blocks[1].fields[0].resolved, '300');
  });

  test('nested blocks are counted and includes listed, not read as fields', () => {
    const blocks = read();

    assert.deepStrictEqual(
      [blocks.blocks[3].nestedCount, blocks.blocks[3].nestedLine, blocks.blocks[3].fields],
      [1, 23, []],
    );
    assert.deepStrictEqual(blocks.own.includes, [{ line: 8, path: 'shared.inc' }]);
  });

  test('a field the schema offers is described by what it takes', () => {
    const lines = ['CommandSet TestCommandSet', 'End', 'Object TestUnit', 'End'];
    const parsed = parseSageIni(lines, schema);
    const [buttons, unit] = parsed.blocks.map((block) => describeSchemaFields(schema, block.context));
    const find = (fields: typeof unit, name: string) => fields.find((field) => field.name === name)?.description;

    assert.deepStrictEqual(
      [find(buttons, '1'), find(unit, 'CommandSet'), find(unit, 'KindOf')?.split(',')[0]],
      ['names a CommandButton', 'names a CommandSet', 'flags from AIRCRAFT'],
    );
  });

  test('fields that say what they take come before those that say nothing', () => {
    const lines = ['Object TestUnit', 'End'];
    const parsed = parseSageIni(lines, schema);
    const fields = describeSchemaFields(schema, parsed.blocks[0].context);
    const firstEmpty = fields.findIndex((field) => !field.description);

    assert.ok(fields.every((field) => field.description !== 'a value'));
    assert.ok(firstEmpty > 0, 'some field says nothing');
    assert.ok(fields.slice(firstEmpty).every((field) => !field.description));
  });

  test('numbered fields are offered in number order', () => {
    const lines = ['CommandSet TestCommandSet', '  1 = Command_A', 'End'];
    const parsed = parseSageIni(lines, schema);
    const card = readBlockCard(schema, parsed, lines, parsed.blocks[0], () => undefined);

    assert.deepStrictEqual(card.addableFields.slice(0, 11), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11']);
  });
});
