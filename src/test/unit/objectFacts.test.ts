import * as assert from 'assert';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import type { DefinitionFinder } from '../../game/objects/definitionFields';
import { readOverviewFacts } from '../../game/objects/objectFacts';
import type { GraphNode } from '../../game/objects/objectGraph';
import { loadSageIniSchema } from './loadSageIniSchema';

const LIBRARY = `ExperienceLevel TestHeroLevel2
  TargetNames = TEST_HEROES
  RequiredExperience = 100
  Rank = 2
  Upgrades = Upgrade_TestLight
  SelectionDecal
    Texture = decal
  End
End
ExperienceLevel OtherLevel1
  TargetNames = OtherHero
  RequiredExperience = 1
  Rank = 1
  Upgrades = Upgrade_Other
End
CommandButton Command_TestLight
  Command = SPECIAL_POWER
  SpecialPower = SpecialAbilityTestLight
  TextLabel = CONTROLBAR:TestLight
  ButtonImage = BI_Light BI_Other
End
CommandButton Command_TrainMinion
  Command = UNIT_BUILD
  Object = TestMinion
End
Object TestMinion
  DisplayName = OBJECT:TestMinion
  Body = ActiveBody ModuleTag_Body
    DisplayName = OBJECT:NotThisOne
  End
End
`;

const TEXT: Record<string, string> = {
  'object:testhero': 'Test Hero',
  'controlbar:testlight': '&Light of Testing',
  'object:testminion': 'Minions',
};

suite('Overview facts', () => {
  test("reads the object's text, its command set's buttons, the units they train and the levels its upgrades come at", async () => {
    const lines = LIBRARY.split('\n');
    const parsed = parseSageIni(lines, loadSageIniSchema());
    const find: DefinitionFinder = async (namespace, name) => {
      const block = parsed.blocks.find((each) => each.keyword.toLowerCase() === namespace.toLowerCase() && each.name === name);

      return block && { parsed, block };
    };
    const row = (keyword: string, value: string, target?: string) => ({ keyword, value, ports: target ? [{ target }] : [] });
    const nodes = [
      { id: 'object', keyword: 'Object', title: 'TestHero', rows: [row('DisplayName', 'OBJECT:TestHero'), row('CommandSet', 'TestSet', 'set')], sections: [] },
      { id: 'set', keyword: 'CommandSet', title: 'TestSet', rows: [row('2', 'Command_TrainMinion'), row('1', 'Command_TestLight')], sections: [] },
    ] as unknown as GraphNode[];
    const facts = await readOverviewFacts(
      { nodes },
      {
        find,
        findText: (label) => TEXT[label.toLowerCase()],
        findMacro: (name) => (name === 'TEST_HEROES' ? 'OtherOne TestHero' : undefined),
        listNames: () => ['TestHeroLevel2', 'OtherLevel1'],
      },
    );

    assert.deepStrictEqual(facts, {
      texts: { 'object:testhero': 'Test Hero' },
      buttons: [
        { slot: '1', name: 'Command_TestLight', command: 'SPECIAL_POWER', object: undefined, upgrade: undefined, power: 'SpecialAbilityTestLight', image: 'BI_Light', text: 'Light of Testing' },
        { slot: '2', name: 'Command_TrainMinion', command: 'UNIT_BUILD', object: 'TestMinion', upgrade: undefined, power: undefined, image: undefined, text: undefined },
      ],
      units: { testminion: 'Minions' },
      levels: { upgrade_testlight: 2 },
      weapons: {},
      macros: {},
    });
  });
  test("reads what each weapon does, a command set a parent names, a horde's members and where each macro a value is written as is defined", async () => {
    const library = `Weapon TestSword
  AttackRange = TEST_REACH
  DelayBetweenShots = 1000
  PreAttackDelay = 500
  PreAttackType = PER_SHOT
  DamageNugget
    Damage = 30
  End
  DamageNugget
    Damage = #ADD( 5 5 )
  End
End
Weapon TestBow
  AttackRange = 200
  ProjectileNugget
    WarheadTemplateName = TestSword
  End
End
CommandSet TestParentSet
  1 = Command_TrainMinion
End
${LIBRARY}`;
    const lines = library.split('\n');
    const parsed = parseSageIni(lines, loadSageIniSchema());
    const find: DefinitionFinder = async (namespace, name) => {
      const block = parsed.blocks.find((each) => each.keyword.toLowerCase() === namespace.toLowerCase() && each.name === name);

      return block && { parsed, block };
    };
    const row = (keyword: string, value: string, target?: string) => ({ keyword, value, ports: target ? [{ target }] : [] });
    const nodes = [
      { id: 'object', keyword: 'ChildObject', title: 'TestChild', rows: [{ ...row('ChildObject', 'TestParent', 'parent'), isHeader: true }, row('MaxHealth', 'TEST_HEALTH')], sections: [] },
      {
        id: 'parent',
        keyword: 'Object',
        title: 'TestParent',
        rows: [row('CommandSet', 'TestParentSet')],
        sections: [
          { keyword: 'WeaponSet', rows: [row('Weapon', 'PRIMARY TestSword SECONDARY TestBow')], sections: [] },
          { keyword: 'Behavior', name: 'HordeContain ModuleTag_Contain', rows: [row('InitialPayload', 'TestMinion 5')], sections: [] },
        ],
      },
    ] as unknown as GraphNode[];
    const macros: Record<string, string> = { TEST_REACH: '25', TEST_HEALTH: '200' };
    const facts = await readOverviewFacts(
      { nodes },
      {
        find,
        findText: (label) => TEXT[label.toLowerCase()],
        findMacro: (name) => macros[name],
        listNames: () => [],
        describeMacro: (name) => (name === 'TEST_HEALTH' ? { uses: 12, path: 'data/ini/macros.ini', isReadOnly: true } : undefined),
      },
    );

    assert.deepStrictEqual(
      [facts.weapons, facts.buttons.map((button) => button.name), facts.units, facts.macros],
      [
        {
          testsword: { damage: '40', nuggets: 2, range: '25', isRanged: false, delay: 1, windUp: 0.6 },
          testbow: { damage: '40', nuggets: 2, range: '200', isRanged: true, warhead: 'TestSword' },
        },
        ['Command_TrainMinion'],
        { testminion: 'Minions' },
        { test_health: { name: 'TEST_HEALTH', value: '200', uses: 12, path: 'data/ini/macros.ini', isReadOnly: true } },
      ],
    );
  });
});
