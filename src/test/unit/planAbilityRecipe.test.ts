import * as assert from 'assert';
import {
  NEXT_STEP,
  PALANTIR_FULL,
  deriveAbilityName,
  describeAddedAbility,
  findMainFile,
  pickButtonImage,
  planAbilityRecipe,
} from '../../game/objects/planAbilityRecipe';
import type { AbilityRecipeRequest } from '../../game/objects/planAbilityRecipe';

const UNIT = ['Object TestUnit', '  CommandSet = TestCommandSet', '  Body = ActiveBody ModuleTag_Body', '  End', 'End', ''];
const COMMAND_SETS = ['CommandSet TestCommandSet', '  1 = Command_Attack', '  2 = Command_Stop', 'End', ''];

const request = (overrides: Partial<AbilityRecipeRequest> = {}): AbilityRecipeRequest => ({
  name: 'Blast',
  module: {
    uri: 'file:///mod/unit.ini',
    version: 4,
    edit: { line: 4, remove: 0, insert: ['  Behavior = SpecialPowerModule ModuleTag_SpecialPowerModule', '  End'] },
  },
  powerTarget: { kind: 'append', uri: 'file:///mod/data/ini/specialpower.ini', version: 1, lines: ['SpecialPower Old', 'End', ''] },
  buttonTarget: { kind: 'create', uri: 'file:///mod/data/ini/commandbutton.ini', lines: ['CommandButton Command_Attack', 'End'], holdsDefinition: false },
  commandSet: { kind: 'edit', uri: 'file:///mod/data/ini/commandset.ini', version: 2, lines: COMMAND_SETS, startLine: 0, endLine: 3 },
  slots: ['1', '2', '3', '4', '5', '6', '7', '8'],
  isStructure: false,
  powerEnum: 'SPECIAL_WOUND_ARROW',
  ...overrides,
});

const describe = (planned: ReturnType<typeof planAbilityRecipe>) =>
  typeof planned === 'string'
    ? planned
    : planned.edits.map((each) => (each.kind === 'create' ? `create ${each.uri}: ${each.lines.join(' | ')}` : `edit ${each.uri} ${each.edit.line}-${each.edit.line + each.edit.remove}: ${each.edit.insert.join(' | ')}`));

suite('planAbilityRecipe', () => {
  test("writes the power, a button casting it, the module reacting to it and the button in the set's first free slot", () => {
    assert.deepStrictEqual(describe(planAbilityRecipe(request())), [
      'edit file:///mod/unit.ini 4-4:   Behavior = SpecialPowerModule ModuleTag_SpecialPowerModule |     SpecialPowerTemplate = SpecialAbilityBlast |   End',
      'edit file:///mod/data/ini/specialpower.ini 2-2:  | SpecialPower SpecialAbilityBlast |   Enum = SPECIAL_WOUND_ARROW |   ReloadTime = 30000 | End',
      "create file:///mod/data/ini/commandbutton.ini: CommandButton Command_Attack | End |  | CommandButton Command_Blast |   Command = SPECIAL_POWER |   SpecialPower = SpecialAbilityBlast |   TextLabel = CONTROLBAR:Blast |   DescriptLabel = CONTROLBAR:ToolTipBlast |   ButtonBorderType = ACTION |   InPalantir = Yes | End",
      'edit file:///mod/data/ini/commandset.ini 3-3:   3 = Command_Blast',
    ]);
  });

  test("copies the game's command set with the new slot in it and points the object at the copy", () => {
    const edits = planAbilityRecipe(
      request({
        commandSet: {
          kind: 'copy',
          name: 'MyMod_TestCommandSet',
          definition: { lines: COMMAND_SETS, startLine: 0, endLine: 3 },
          target: { kind: 'create', uri: 'file:///mod/data/ini/commandset.ini', lines: COMMAND_SETS, holdsDefinition: true },
          rewired: [{ uri: 'file:///mod/unit.ini', version: 4, lines: UNIT, ports: [{ line: 1, start: 15, end: 29, name: 'TestCommandSet' }] }],
        },
      }),
    );

    assert.deepStrictEqual(describe(edits).slice(3), [
      'create file:///mod/data/ini/commandset.ini: CommandSet TestCommandSet |   1 = Command_Attack |   2 = Command_Stop | End |  | CommandSet MyMod_TestCommandSet |   1 = Command_Attack |   2 = Command_Stop |   3 = Command_Blast | End',
      'edit file:///mod/unit.ini 1-2:   CommandSet = MyMod_TestCommandSet',
    ]);
  });

  test('fills only the six slots the palantir shows, and refuses when all six are taken', () => {
    const set = (slots: string[]) => {
      const lines = ['CommandSet TestCommandSet', ...slots.map((slot) => `  ${slot} = Command_Taken`), 'End', ''];

      return { kind: 'edit' as const, uri: 'file:///mod/data/ini/commandset.ini', version: 2, lines, startLine: 0, endLine: lines.length - 2 };
    };

    assert.deepStrictEqual(
      [
        describe(planAbilityRecipe(request({ commandSet: set(['1', '2', '3', '4', '5', '6', '13']) }))),
        describe(planAbilityRecipe(request({ commandSet: set(['1', '13']) })))[3],
      ],
      [PALANTIR_FULL, 'edit file:///mod/data/ini/commandset.ini 3-3:   2 = Command_Blast'],
    );
  });

  test("shows a structure's button in its radial menu too, on the menu's first page", () => {
    const set = (lines: string[]) => ({ kind: 'edit' as const, uri: 'file:///mod/data/ini/commandset.ini', version: 2, lines, startLine: 0, endLine: lines.length - 2 });
    const firstPage = ['CommandSet TestCommandSet', '  InitialVisible = 2', '  1 = Command_Sell'];
    const edits = describe(planAbilityRecipe(request({ isStructure: true, commandSet: set([...firstPage, 'End', '']) })));

    assert.deepStrictEqual(
      [
        /InPalantir = Yes \| {3}Radial = Yes \| End$/.test(edits[2]),
        edits[3],
        describe(planAbilityRecipe(request({ isStructure: true, commandSet: set([...firstPage, '  2 = Command_Build', 'End', '']) }))),
      ],
      [true, 'edit file:///mod/data/ini/commandset.ini 3-3:   2 = Command_Blast', PALANTIR_FULL],
    );
  });

  test('refuses a name that is not one word', () => {
    assert.strictEqual(describe(planAbilityRecipe(request({ name: 'Two words' }))), 'Two words cannot be written as a name');
  });

  test('writes into the file holding most of a kind of definition', () => {
    assert.strictEqual(
      findMainFile(['data/ini/createaherospecialpowers.ini', 'data/ini/specialpower.ini', undefined, 'data/ini/specialpower.ini']),
      'data/ini/specialpower.ini',
    );
  });

  test('writes the power and the button once when one file takes both', () => {
    const shared = { kind: 'append' as const, uri: 'file:///mod/data/ini/abilities.ini', version: 1, lines: ['End', ''] };
    const edits = describe(planAbilityRecipe(request({ powerTarget: shared, buttonTarget: shared })));

    assert.strictEqual(edits.length, 3);
    assert.match(edits[1], /^edit file:\/\/\/mod\/data\/ini\/abilities\.ini 1-1: {2}\| SpecialPower SpecialAbilityBlast .* \| CommandButton Command_Blast /);
  });

  test("writes the button and the copy of the game's command set once when one mod file takes both", () => {
    const shared = { kind: 'append' as const, uri: 'file:///mod/data/ini/abilities.ini', version: 1, lines: ['End', ''] };
    const edits = describe(
      planAbilityRecipe(
        request({
          buttonTarget: shared,
          commandSet: {
            kind: 'copy',
            name: 'MyMod_TestCommandSet',
            definition: { lines: COMMAND_SETS, startLine: 0, endLine: 3 },
            target: shared,
            rewired: [{ uri: 'file:///mod/unit.ini', version: 4, lines: UNIT, ports: [{ line: 1, start: 15, end: 29, name: 'TestCommandSet' }] }],
          },
        }),
      ),
    );

    const written = typeof edits === 'string' ? [edits] : edits;
    const inShared = written.filter((each) => each.includes('abilities.ini'));

    assert.deepStrictEqual([written.length, inShared.length], [4, 1]);
    assert.match(inShared[0], /^edit \S+ 1-1: {2}\| CommandButton Command_Blast .* End \| {2}\| CommandSet MyMod_TestCommandSet .* {3}3 = Command_Blast \| End$/);
  });

  test("writes the button's image and its text into a copy of the game's whole string table, the labels its button names", () => {
    const table = ['GUI:Old', '"Old"', 'END', ''];
    const edits = describe(
      planAbilityRecipe(
        request({
          buttonImage: 'BI_Blast',
          labels: {
            target: { kind: 'create', uri: 'file:///mod/data/lotr.str', lines: table, holdsDefinition: false },
            text: 'Blast',
            description: 'Blast: a new ability of Test Unit',
          },
        }),
      ),
    );

    assert.match(edits[2], /TextLabel = CONTROLBAR:Blast \| {3}DescriptLabel = CONTROLBAR:ToolTipBlast \| {3}ButtonImage = BI_Blast \|/);
    assert.strictEqual(
      (edits as string[]).find((each) => each.includes('lotr.str')),
      'create file:///mod/data/lotr.str: GUI:Old | "Old" | END |  | CONTROLBAR:Blast | "Blast" | END |  | CONTROLBAR:ToolTipBlast | "Blast: a new ability of Test Unit" | END',
    );
  });

  test("takes the image of the set's first ability button, else the unit's own", () => {
    const button = (command: string, image?: string) => ({ slot: '1', name: 'Command_X', command, image });

    assert.deepStrictEqual(
      [
        pickButtonImage([button('TOGGLE_STANCE', 'BI_Stance'), button('SPECIAL_POWER'), button('SPECIAL_POWER', 'BI_Light')], 'BI_Unit'),
        pickButtonImage([button('TOGGLE_STANCE', 'BI_Stance')], 'BI_Unit BI_Other'),
      ],
      ['BI_Light', 'BI_Unit'],
    );
  });

  test("names the ability's identifiers after the mod, the unit and the name players read, and says what is left to do", () => {
    assert.deepStrictEqual(
      [deriveAbilityName('MyMod', 'GondorFighter', 'war cry!'), deriveAbilityName('MyMod', 'GondorFighter', '!!')],
      ['MyMod_GondorFighterWarCry', ''],
    );
    assert.deepStrictEqual(describeAddedAbility('War Cry', 'GondorFighter', '3', ['a.ini', 'b.ini'], true), {
      text: `Added War Cry as button 3. ${NEXT_STEP}`,
      where: '2 files: a.ini, b.ini.',
    });
  });

  test('writes a boost to nearby allies as the module applying a ModifierList it writes beside the power', () => {
    const edits = describe(
      planAbilityRecipe(
        request({ effect: { kind: 'boost', target: { kind: 'append', uri: 'file:///mod/data/ini/attributemodifier.ini', version: 3, lines: ['End', ''] } } }),
      ),
    ) as string[];

    assert.match(edits[0], /SpecialPowerTemplate = SpecialAbilityBlast \| {5}AttributeModifier = BlastBoost \| {5}AttributeModifierRange = 200 \|/);
    assert.match(
      edits.find((each) => each.includes('attributemodifier.ini'))!,
      /ModifierList BlastBoost \| {3}Category = LEADERSHIP \| {3}Modifier = DAMAGE_MULT 125% \| {3}Modifier = ARMOR 25% \| {3}Duration = 20000 \| End$/,
    );
  });
});
