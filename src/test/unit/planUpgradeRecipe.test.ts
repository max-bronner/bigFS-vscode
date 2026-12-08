import * as assert from 'assert';
import { PALANTIR_FULL } from '../../game/objects/planAbilityRecipe';
import { describeAddedUpgrade, pickUpgradeImage, planUpgradeRecipe } from '../../game/objects/planUpgradeRecipe';
import type { UpgradeRecipeRequest } from '../../game/objects/planUpgradeRecipe';

const UNIT = ['Object TestBarracks', '  CommandSet = TestCommandSet', '  KindOf = STRUCTURE', 'End', ''];
const COMMAND_SETS = ['CommandSet TestCommandSet', '  1 = Command_Build', '  2 = Command_Sell', 'End', ''];

const request = (overrides: Partial<UpgradeRecipeRequest> = {}): UpgradeRecipeRequest => ({
  name: 'Blades',
  type: 'OBJECT',
  cost: 100,
  time: 10,
  module: {
    uri: 'file:///mod/unit.ini',
    version: 4,
    edit: { line: 3, remove: 0, insert: ['  Behavior = ArmorUpgrade ModuleTag_ArmorUpgrade', '  End'] },
    type: 'ArmorUpgrade',
  },
  upgradeTarget: { kind: 'append', uri: 'file:///mod/data/ini/upgrade.ini', version: 1, lines: ['Upgrade Old', 'End', ''] },
  buttonTarget: { kind: 'create', uri: 'file:///mod/data/ini/commandbutton.ini', lines: ['CommandButton Command_Build', 'End'], holdsDefinition: false },
  commandSet: { kind: 'edit', uri: 'file:///mod/data/ini/commandset.ini', version: 2, lines: COMMAND_SETS, startLine: 0, endLine: 3 },
  slots: ['1', '2', '3', '4', '5', '6', '7', '8'],
  isStructure: false,
  ...overrides,
});

const describe = (planned: ReturnType<typeof planUpgradeRecipe>) =>
  typeof planned === 'string'
    ? planned
    : planned.edits.map((each) => (each.kind === 'create' ? `create ${each.uri}: ${each.lines.join(' | ')}` : `edit ${each.uri} ${each.edit.line}-${each.edit.line + each.edit.remove}: ${each.edit.insert.join(' | ')}`));

suite('planUpgradeRecipe', () => {
  test("writes the upgrade, a button buying it, the module reacting to it and the button in the set's first free slot", () => {
    assert.deepStrictEqual(describe(planUpgradeRecipe(request())), [
      'edit file:///mod/unit.ini 3-3:   Behavior = ArmorUpgrade ModuleTag_ArmorUpgrade |     TriggeredBy = Upgrade_Blades |     ArmorSetFlag = PLAYER_UPGRADE |   End',
      'edit file:///mod/data/ini/upgrade.ini 2-2:  | Upgrade Upgrade_Blades |   DisplayName = UPGRADE:Blades |   Type = OBJECT |   BuildCost = 100 |   BuildTime = 10 | End',
      'create file:///mod/data/ini/commandbutton.ini: CommandButton Command_Build | End |  | CommandButton Command_Upgrade_Blades |   Command = OBJECT_UPGRADE |   Options = CANCELABLE |   Upgrade = Upgrade_Blades |   TextLabel = CONTROLBAR:Upgrade_Blades |   DescriptLabel = CONTROLBAR:ToolTipUpgrade_Blades |   ButtonBorderType = UPGRADE |   InPalantir = Yes | End',
      'edit file:///mod/data/ini/commandset.ini 3-3:   3 = Command_Upgrade_Blades',
    ]);
  });

  test('a player upgrade is bought with PLAYER_UPGRADE, and a needed upgrade sets NEED_UPGRADE beside NeededUpgrade', () => {
    const edits = describe(planUpgradeRecipe(request({ type: 'PLAYER', neededUpgrade: 'Upgrade_TestForgeLevel2', buttonImage: 'TestImage', isStructure: true })));

    assert.ok(Array.isArray(edits));
    assert.match(edits[1], /\| {3}Type = PLAYER \|/);
    assert.match(
      edits[2],
      /Command = PLAYER_UPGRADE \| {3}Options = NEED_UPGRADE CANCELABLE \| {3}Upgrade = Upgrade_Blades \| {3}NeededUpgrade = Upgrade_TestForgeLevel2 \|.* {3}ButtonImage = TestImage \|.* {3}Radial = Yes \| End$/,
    );
  });

  test("copies the game's command set with the new slot in it and points the object at the copy", () => {
    const edits = planUpgradeRecipe(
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
      'create file:///mod/data/ini/commandset.ini: CommandSet TestCommandSet |   1 = Command_Build |   2 = Command_Sell | End |  | CommandSet MyMod_TestCommandSet |   1 = Command_Build |   2 = Command_Sell |   3 = Command_Upgrade_Blades | End',
      'edit file:///mod/unit.ini 1-2:   CommandSet = MyMod_TestCommandSet',
    ]);
  });

  test('writes the text of the upgrade and its button into the string table, and no module when none is asked', () => {
    const edits = describe(
      planUpgradeRecipe(
        request({
          module: undefined,
          labels: { target: { kind: 'append', uri: 'file:///mod/data/lotr.str', version: 3, lines: ['OBJECT:Test', '"Test"', 'END', ''] }, text: 'Sharp Blades', description: 'Sharp Blades: a new upgrade of Test' },
        }),
      ),
    );

    assert.ok(Array.isArray(edits));
    assert.ok(!edits.some((each) => each.includes('unit.ini')));
    assert.strictEqual(
      edits.find((each) => each.includes('lotr.str')),
      'edit file:///mod/data/lotr.str 3-3:  | UPGRADE:Blades | "Sharp Blades" | END |  | CONTROLBAR:Upgrade_Blades | "Sharp Blades" | END |  | CONTROLBAR:ToolTipUpgrade_Blades | "Sharp Blades: a new upgrade of Test" | END',
    );
  });

  test('refuses a full palantir, a name that is not one word and a cost that is not a number', () => {
    const lines = ['CommandSet TestCommandSet', ...['1', '2', '3', '4', '5', '6'].map((slot) => `  ${slot} = Command_Taken`), 'End', ''];

    assert.deepStrictEqual(
      [
        planUpgradeRecipe(request({ commandSet: { kind: 'edit', uri: 'file:///mod/data/ini/commandset.ini', version: 2, lines, startLine: 0, endLine: 7 } })),
        planUpgradeRecipe(request({ name: 'Two words' })),
        planUpgradeRecipe(request({ cost: Number.NaN })),
      ],
      [PALANTIR_FULL, 'Two words cannot be written as a name', 'The cost and the time are numbers of zero or more'],
    );
  });

  test("takes the image of the command set's other upgrade buttons first", () => {
    assert.deepStrictEqual(
      [
        pickUpgradeImage(
          [
            { slot: '1', name: 'Command_Power', command: 'SPECIAL_POWER', image: 'PowerImage' },
            { slot: '2', name: 'Command_Upgrade', command: 'OBJECT_UPGRADE', image: 'UpgradeImage' },
          ],
          'UnitImage',
        ),
        pickUpgradeImage([], 'UnitImage'),
      ],
      ['UpgradeImage', 'UnitImage'],
    );
  });

  test('says what was written and what is left to do', () => {
    assert.deepStrictEqual(describeAddedUpgrade('Sharp Blades', '3', ['a.ini', 'b.ini'], true, 'ArmorUpgrade'), {
      text: 'Added Sharp Blades as button 3. Set what ArmorUpgrade changes in Detail.',
      where: '2 files: a.ini, b.ini.',
    });
  });
});
