import * as assert from 'assert';
import { assignConcepts, findOwnConcept, keepConcepts } from '../../game/objects/objectConcepts';
import { describeName, findGraphFrames, placeFramedGraph, placeFrames } from '../../game/objects/objectFrames';
import type { GraphFrame } from '../../game/objects/objectFrames';
import { buildObjectGraph } from '../../game/objects/objectGraph';
import type { BuiltObjectGraph, GraphNode, GraphPlace, ObjectGraph, ResolvedDefinition } from '../../game/objects/objectGraph';
import { buildOverview, describeLineage } from '../../game/objects/objectOverview';
import { NODE_WIDTH, measureGraphNode } from '../../game/objects/objectGraphLayout';
import type { Point } from '../../game/objects/objectGraphLayout';
import type { OverviewCard, OverviewValue } from '../../game/objects/objectOverview';
import { NO_FACTS } from '../../game/objects/objectFacts';
import type { OverviewFacts } from '../../game/objects/objectFacts';
import { listWriteChoices, planMacroEdit, planValueWrite } from '../../game/objects/overviewEdits';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { loadSageIniSchema } from './loadSageIniSchema';

const schema = loadSageIniSchema();

const UNIT = `Object TestUnit
  DisplayName = OBJECT:TestUnit
  CommandSet = TestCommandSet
  VoiceSelect = TestVoice
  Body = ActiveBody ModuleTag_Body
    MaxHealth = 200
  End
  ArmorSet
    Conditions = None
    Armor = TestArmor
  End
  LocomotorSet
    Locomotor = TestLocomotor
    Condition = SET_NORMAL
    Speed = 30
  End
  WeaponSet
    Conditions = None
    Weapon = PRIMARY TestSword
  End
  Behavior = SpecialPowerModule ModuleTag_Light
    SpecialPowerTemplate = SpecialAbilityTestLight
  End
  Behavior = WeaponSetUpgrade ModuleTag_Blades
    TriggeredBy = Upgrade_TestBlades
  End
  Behavior = SpawnBehavior ModuleTag_Spawn
    SpawnTemplateName = TestMinion
  End
  Draw = W3DScriptedModelDraw ModuleTag_Draw
    DefaultModelConditionState
      Model = TU_SKN
    End
  End
End
`;

const LIBRARY = `Weapon TestSword
  AttackRange = 30
  DamageNugget
    Damage = 30
    DamageType = SLASH
  End
End
Weapon TestBow
  AttackRange = 200
  ProjectileNugget
    WarheadTemplateName = TestSword
  End
End
Locomotor TestLocomotor
  Acceleration = 500
End
CommandSet TestCommandSet
  1 = Command_TestLight
End
CommandButton Command_TestLight
  Command = SPECIAL_POWER
  SpecialPower = SpecialAbilityTestLight
End
SpecialPower SpecialAbilityTestLight
  ReloadTime = 3000
End
Object TestMinion
  VisionRange = 10
End
`;

const read = (text: string) => {
  const lines = text.split('\n');

  return { lines, parsed: parseSageIni(lines, schema) };
};

const place = (path: string, line: number, isReadOnly: boolean): GraphPlace => ({
  uri: `file:///${path}`,
  line,
  kind: 'looseFile',
  path,
  isReadOnly,
});

const build = async (unitText = UNIT, expanded: string[] = [], macros: Record<string, string> = {}): Promise<ObjectGraph> => {
  const library = read(LIBRARY);
  const resolve = (namespace: string, name: string): Promise<ResolvedDefinition | undefined> => {
    const block = library.parsed.blocks.find(
      (each) => each.keyword.toLowerCase() === namespace.toLowerCase() && each.name?.toLowerCase() === name.toLowerCase(),
    );

    return Promise.resolve(block && { name, keyword: block.keyword, place: place('game.ini', block.startLine, true), ...library });
  };
  const built = (await buildObjectGraph({
    schema,
    ...read(unitText),
    line: 0,
    place: place('unit.ini', 0, false),
    resolveMacro: (name) => macros[name],
    resolve,
    expanded: new Set(expanded),
  })) as BuiltObjectGraph;

  return built.graph;
};

const buildExpanded = async () => {
  const graph = await build();
  const commandSet = graph.nodes.find((node) => node.title === 'TestCommandSet')!;

  return build(UNIT, commandSet.rows.flatMap((row) => row.ports.map((port) => port.targetKey)));
};

const describeCard = (card: OverviewCard) =>
  `${card.label}: ${card.lines
    .map(
      (line) =>
        `${line.label ? `${line.label}: ` : ''}${line.parts
          .map((part) => ('text' in part ? part.text : `${part.value.shown}${part.unit ? ` ${part.unit}` : ''} [${describeSource(part.value)}]`))
          .join('')}`,
    )
    .join(' | ')}`;

const findNode = (graph: ObjectGraph, title: string) => graph.nodes.find((node) => node.title === title)!;

const describeSource = (value: OverviewValue) => `${value.origin === 'inherited' ? `inherited from ${value.owner}` : value.isReadOnly ? 'game' : 'mod'}${value.isReadOnly ? ', locked' : ''}`;

const buildChild = async (isParentReadOnly: boolean): Promise<ObjectGraph> => {
  const child = UNIT.replace('Object TestUnit', 'ChildObject TestChild TestUnit')
    .replace('Weapon = PRIMARY TestSword', 'Weapon = PRIMARY TestBow')
    .replace('  DisplayName = OBJECT:TestUnit\n', '');
  const parentLibrary = read(UNIT);
  const library = read(LIBRARY);
  const built = (await buildObjectGraph({
    schema,
    ...read(child),
    line: 0,
    place: place('unit.ini', 0, false),
    resolveMacro: () => undefined,
    resolve: (namespace, name) => {
      if (name === 'TestUnit') {
        return Promise.resolve({ name, keyword: 'Object', place: place('parent.ini', 0, isParentReadOnly), ...parentLibrary });
      }

      const block = library.parsed.blocks.find(
        (each) => each.keyword.toLowerCase() === namespace.toLowerCase() && each.name?.toLowerCase() === name.toLowerCase(),
      );

      return Promise.resolve(block && { name, keyword: block.keyword, place: place('game.ini', block.startLine, true), ...library });
    },
    expanded: new Set(),
  })) as BuiltObjectGraph;

  return built.graph;
};

suite('Object overview', () => {
  test('a module takes its concept from its type, then from the power it names or the upgrade it waits for, then its keyword', () => {
    const module = (moduleType: string, keyword = 'Behavior', rowKeyword = 'X', namespaces: string[] = []): GraphNode =>
      ({
        kind: 'module',
        keyword,
        moduleType,
        rows: [{ keyword: rowKeyword, ports: [{ namespaces }] }],
        sections: [],
      }) as unknown as GraphNode;

    assert.deepStrictEqual(
      [
        findOwnConcept(module('FireWeaponUpdate')),
        findOwnConcept(module('ActiveBody', 'Body')),
        findOwnConcept(module('SomeNewPower', 'Behavior', 'SpecialPowerTemplate', ['SpecialPower'])),
        findOwnConcept(module('SomeNewUpgrade', 'Behavior', 'TriggeredBy')),
        findOwnConcept(module('', 'WeaponSet')),
        findOwnConcept({ kind: 'definition', namespace: 'Locomotor', keyword: 'Locomotor' } as GraphNode),
        findOwnConcept(module('PassiveAreaEffectBehavior')),
        findOwnConcept(module('BannerCarrierUpdate')),
      ],
      ['combat', 'defence', 'abilities', 'upgrades', 'combat', 'movement', 'abilities', 'spawns'],
    );
  });

  test('a definition with no concept of its own takes the concept of the nearest node naming it', async () => {
    const graph = await buildExpanded();
    const concepts = assignConcepts(graph);

    assert.deepStrictEqual(
      ['TestSword', 'TestCommandSet', 'Command_TestLight', 'SpecialAbilityTestLight', 'TestMinion'].map(
        (title) => concepts.get(findNode(graph, title).id),
      ),
      ['combat', 'abilities', 'abilities', 'abilities', 'spawns'],
    );
  });

  test('each card sums up its concept in plain words, every value saying where it comes from', async () => {
    const cards = buildOverview(await buildExpanded());

    assert.deepStrictEqual(cards.map(describeCard), [
      'Combat: Sword: 30 damage [game, locked], melee, reach 30 [game, locked]',
      'Defence: Health: 200 [mod] | Armor: Test Armor',
      'Movement: Normal: Speed 30 [mod]',
      'Abilities: Test Light',
      'Upgrades: Changed by: Test Blades → switches weapons',
      'Look: Default: TU_SKN [mod]',
      'Sounds: Voice set: Test · 1 voice',
      'Text: Name: OBJECT:TestUnit [mod]',
      'Produces: Creates: Test Minion',
    ]);
  });

  test('values read as the numbers and text they stand for; what trains, unlocks and recruiting costs come from the facts', async () => {
    const unit = UNIT.replace(
      '  CommandSet = TestCommandSet\n',
      '  CommandSet = TestCommandSet\n  BuildCost = TEST_COST\n  BuildTime = 20\n  CommandPoints = 10\n',
    ).replace(
      '  Behavior = WeaponSetUpgrade',
      '  Behavior = UnpauseSpecialPowerUpgrade ModuleTag_Unlock\n    SpecialPowerTemplate = SpecialAbilityTestLight\n    TriggeredBy = Upgrade_TestLight\n  End\n  Behavior = WeaponSetUpgrade',
    );
    const facts: OverviewFacts = {
      texts: { 'object:testunit': 'Test Unit' },
      buttons: [
        { slot: '1', name: 'Command_TestLight', command: 'SPECIAL_POWER', power: 'SpecialAbilityTestLight', text: 'Light of Testing' },
        { slot: '2', name: 'Command_TrainMinion', command: 'UNIT_BUILD', object: 'TestMinion' },
      ],
      units: { testminion: 'Minions' },
      levels: { upgrade_testlight: 2, upgrade_testblades: 3 },
      weapons: {},
      macros: {},
    };
    const cards = buildOverview(await build(unit, [], { TEST_COST: '1500' }), facts);
    const name = cards.find((card) => card.key === 'text')!.lines[0].parts[0];

    assert.deepStrictEqual(
      [3, 4, 7, 8, 9].map((at) => describeCard(cards[at])),
      [
        'Abilities: Light of Testing · from level 2',
        'Upgrades: Level 3: Test Blades → switches weapons',
        'Text: Name: Test Unit [mod]',
        'Produces: Trains: Minions | Creates: Test Minion',
        'Recruiting: Cost 1500 [mod] · 20 s [mod] · 10 command points [mod]',
      ],
    );
    assert.strictEqual('value' in name && name.value.writtenAs, 'OBJECT:TestUnit');
  });

  test('a weapon with a projectile is ranged, and a value the object inherits says so', async () => {
    const cards = buildOverview(await buildChild(false)).map(describeCard);

    assert.deepStrictEqual(
      [cards[0], cards[7]],
      ['Combat: Bow: ranged, range 200 [game, locked]', 'Text: Name: OBJECT:TestUnit [inherited from TestUnit]'],
    );
  });

  test("a value inherited from the game's read-only files is locked, offering a copy, not edited in place", async () => {
    assert.strictEqual(
      buildOverview(await buildChild(true)).map(describeCard)[7],
      'Text: Name: OBJECT:TestUnit [inherited from TestUnit, locked]',
    );
  });

  test("an ability's frame runs from its button and the module reacting to its power to the power, and a weapon set's holds its weapons", async () => {
    const graph = await buildExpanded();
    const frames = findGraphFrames(graph);
    const titles = (ids: string[]) => ids.map((id) => graph.nodes.find((node) => node.id === id)!.title);

    assert.deepStrictEqual(
      frames.map((frame) => [frame.label, titles(frame.nodes)]),
      [
        ['Ability · Test Light', ['Command_TestLight', 'SpecialPowerModule', 'SpecialAbilityTestLight']],
        ['Weapons · normal', ['WeaponSet', 'TestSword']],
      ],
    );
    assert.strictEqual(describeName('SpecialAbilityIstariLight'), 'Istari Light');
  });

  test('choosing concepts keeps the object and those concepts with the wires between them; none chosen keeps all', async () => {
    const graph = await buildExpanded();
    const kept = keepConcepts(graph, new Set(['movement']));

    assert.deepStrictEqual(
      [kept.nodes.map((node) => node.title), kept.wires.length, keepConcepts(graph, new Set()) === graph],
      [['TestUnit', 'LocomotorSet', 'TestLocomotor'], 2, true],
    );
  });

  test("a graph filtered by concept is laid out on its own, where the user's moves do not apply and no node covers another", async () => {
    const graph = await buildExpanded();
    const filtered = keepConcepts(graph, new Set(['combat', 'abilities']));
    const userPlaced = Object.fromEntries(graph.nodes.slice(1).map((node) => [node.id, { x: 460, y: 0 }]));
    const place = (shown: ObjectGraph, isFiltered: boolean) =>
      placeFramedGraph(shown, findGraphFrames(shown), {
        kept: userPlaced,
        userPlaced,
        isFiltered,
        isCollapsed: () => false,
        isFrameClosed: () => false,
      });
    const findOverlaps = (shown: ObjectGraph, positions: Record<string, Point>) => {
      const boxes = shown.nodes.map((node) => ({ id: node.id, ...positions[node.id], height: measureGraphNode(node, false).height }));

      return boxes.flatMap((a, at) =>
        boxes
          .slice(at + 1)
          .filter((b) => a.x < b.x + NODE_WIDTH && b.x < a.x + NODE_WIDTH && a.y < b.y + b.height && b.y < a.y + a.height)
          .map((b) => `${a.id} on ${b.id}`),
      );
    };
    const whole = place(graph, false);

    assert.deepStrictEqual(
      [filtered.nodes.length > 4, findOverlaps(filtered, place(filtered, true))],
      [true, []],
    );
    assert.ok(graph.nodes.slice(1).every((node) => whole[node.id].x === 460 && whole[node.id].y === 0));
  });

  test('frames are laid out in bands from the top, their nodes side by side; the rest follows below and a moved node stays', () => {
    const frames: GraphFrame[] = [
      { id: 'a', kind: 'ability', label: 'Ability: A', nodes: ['button', 'power'] },
      { id: 'b', kind: 'weaponSet', label: 'Weapons: default', nodes: ['set', 'sword'] },
    ];
    const positions = {
      object: { x: 0, y: 0 },
      set: { x: 460, y: 0 },
      body: { x: 460, y: 200 },
      power: { x: 920, y: 0 },
      sword: { x: 920, y: 300 },
      button: { x: 1380, y: 0 },
      moved: { x: 5, y: 5 },
    };
    const heights = { object: 400, set: 100, body: 80, power: 120, sword: 90, button: 60, moved: 10 };

    assert.deepStrictEqual(placeFrames(positions, heights, frames, new Set(['object', 'moved'])), {
      object: { x: 0, y: 0 },
      moved: { x: 5, y: 5 },
      button: { x: 920, y: 38 },
      power: { x: 1240, y: 38 },
      set: { x: 460, y: 232 },
      sword: { x: 780, y: 232 },
      body: { x: 460, y: 368 },
    });
  });
});

const buildOver = async (objectText: string, libraryText: string, macros: Record<string, string> = {}, isLibraryReadOnly = true): Promise<ObjectGraph> => {
  const library = read(libraryText);
  const built = (await buildObjectGraph({
    schema,
    ...read(objectText),
    line: 0,
    place: place('unit.ini', 0, false),
    resolveMacro: (name) => macros[name],
    resolve: (namespace, name) => {
      const block = library.parsed.blocks.find(
        (each) =>
          each.name?.split(/\s+/)[0].toLowerCase() === name.toLowerCase() &&
          (each.keyword.toLowerCase() === namespace.toLowerCase() || (/object$/i.test(each.keyword) && namespace === 'Object')),
      );

      return Promise.resolve(block && { name, keyword: block.keyword, place: place('library.ini', block.startLine, isLibraryReadOnly), ...library });
    },
    expanded: new Set(),
  })) as BuiltObjectGraph;

  return built.graph;
};

const findCard = (cards: OverviewCard[], key: string) => describeCard(cards.find((card) => card.key === key)!);

const findValue = (cards: OverviewCard[], key: string, keyword: string): OverviewValue =>
  cards
    .find((card) => card.key === key)!
    .lines.flatMap((line) => line.parts)
    .flatMap((part) => ('value' in part ? [part.value] : []))
    .find((value) => value.keyword === keyword)!;

suite('Object overview, as the game builds the object', () => {
  const UPGRADED = UNIT.replace(
    '  Behavior = SpecialPowerModule',
    `  WeaponSet
    Conditions = PLAYER_UPGRADE
    Weapon = PRIMARY TestSwordUpgraded
  End
  ArmorSet
    Conditions = PLAYER_UPGRADE
    Armor = TestHeavyArmor
  End
  Behavior = ArmorUpgrade ModuleTag_Armor
    TriggeredBy = Upgrade_TestArmor
    ArmorSetFlag = PLAYER_UPGRADE
  End
  Behavior = SpecialPowerModule`,
  );
  const UPGRADE_FACTS: OverviewFacts = {
    ...NO_FACTS,
    buttons: [{ slot: '1', name: 'Command_Blades', command: 'OBJECT_UPGRADE', upgrade: 'Upgrade_TestBlades', text: 'Forged Blades' }],
    weapons: {
      testsword: { damage: '30', nuggets: 1, range: '30', isRanged: false, delay: 1.2, windUp: 0.4 },
      testswordupgraded: { damage: '60', nuggets: 1, range: '30', isRanged: false },
    },
  };

  test('an upgrade line says what the upgrade changes, and the value it changes says so in its tooltip', async () => {
    const cards = buildOverview(await build(UPGRADED), UPGRADE_FACTS);

    assert.deepStrictEqual(
      findCard(cards, 'upgrades'),
      'Upgrades: Buys: Forged Blades → Sword 30 → 60 damage | Changed by: Test Armor → armor Test Armor → Test Heavy Armor',
    );
    assert.deepStrictEqual(findValue(cards, 'combat', 'Damage').changedBy, ['Forged Blades: Sword 30 → 60 damage']);
    assert.match(findCard(cards, 'combat'), /^Combat: Normal · Sword: 30 damage \[game, locked\], melee, reach 30 \[game, locked\], every 1\.6 s/);
  });

  test('every line links to the node it sums up', async () => {
    const graph = await build(UPGRADED);
    const ids = new Set(graph.nodes.map((node) => node.id));
    const lines = buildOverview(graph, UPGRADE_FACTS)
      .flatMap((card) => card.lines)
      .filter((line) => !line.parts.every((part) => 'text' in part && part.text === 'None'));

    assert.ok(lines.length > 8);
    assert.deepStrictEqual(lines.filter((line) => !line.link || !ids.has(line.link.node)).map((line) => line.label), []);
  });

  test("a ChildObject of a ChildObject is read with its grandparent's modules, which the graph loads however far out", async () => {
    const library = `${UNIT}ChildObject TestChild TestUnit
  VoiceSelect = OtherVoice
End
${LIBRARY}`;
    const graph = await buildOver('ChildObject TestGrandchild TestChild\n  BuildCost = 10\nEnd\n', library);

    assert.deepStrictEqual(
      ['look', 'sounds'].map((key) => findCard(buildOverview(graph), key)),
      ['Look: Default: TU_SKN [inherited from TestUnit, locked]', 'Sounds: Voice set: Other · 1 voice'],
    );
  });

  test('a ChildObject is read with what its parent writes, says what it overrides, and says None only of what is really missing', async () => {
    const child = `ChildObject TestChild TestUnit
  VoiceSelect = OtherVoice
  Body = ActiveBody ModuleTag_Body
    MaxHealth = 300
  End
End
`;
    const graph = await buildOver(child, `${UNIT}${LIBRARY}`);
    const cards = buildOverview(graph, { ...NO_FACTS, weapons: { testsword: { damage: '30', nuggets: 1, range: '30', isRanged: false } } });

    assert.deepStrictEqual(describeLineage(graph), { keyword: 'ChildObject', parent: 'TestUnit', parentNode: 'def:object:testunit', overrides: 2 });
    assert.deepStrictEqual(
      ['combat', 'defence', 'movement', 'abilities', 'look', 'sounds'].map((key) => findCard(cards, key)),
      [
        'Combat: Sword: 30 damage, melee, reach 30',
        'Defence: Health: 300 [mod] | Armor: Test Armor',
        'Movement: Normal: Speed 30 [inherited from TestUnit, locked]',
        'Abilities: Test Light',
        'Look: Default: TU_SKN [inherited from TestUnit, locked]',
        'Sounds: Voice set: Other · 1 voice',
      ],
    );
  });

  test("a horde lists its members, counted through a macro's arithmetic, fights as a member and counts what it names but does not create", async () => {
    const horde = `Object TestHorde
  KindOf = HORDE
  Behavior = HordeContain ModuleTag_Contain
    InitialPayload = TestMember TEST_HORDE_SIZE
    Slots = 10
    BannerCarriersAllowed = TestBanner
    BannerCarrierMinLevel = 2
  End
  Behavior = EmotionTrackerUpdate ModuleTag_Emotions
    AddEmotion = Terror_Base
  End
  WeaponSet
    Conditions = None
    Weapon = PRIMARY TestRangefinder
  End
End
`;
    const library = `Object TestMember
  Body = ActiveBody ModuleTag_Body
    MaxHealth = 50
  End
  ArmorSet
    Conditions = None
    Armor = TestArmor
  End
  WeaponSet
    Conditions = None
    Weapon = PRIMARY TestSword
  End
End
Object TestBanner
  VisionRange = 10
End
EmotionNugget Terror_Base
  Duration = 100
End
${LIBRARY}`;
    const graph = await buildOver(horde, library, { TEST_HORDE_SIZE: '#MULTIPLY( TEST_RANKS 2 )', TEST_RANKS: '3' });
    const emotions = graph.nodes.find((node) => node.moduleTag === 'ModuleTag_Emotions')!;

    emotions.moduleType = 'SpawnBehavior';

    const cards = buildOverview(graph, {
      ...NO_FACTS,
      units: { testmember: 'Members', testbanner: 'Standard' },
      weapons: { testsword: { damage: '30', nuggets: 1, range: '30', isRanged: false } },
    });

    assert.deepStrictEqual(
      [cards[0], ...['combat', 'defence', 'spawns'].map((key) => cards.find((card) => card.key === key)!)].map((card) => [describeCard(card), card.tag]),
      [
        ['Members: 6 × Members, 1 × Standard (banner)', undefined],
        ['Combat: Sword: 30 damage, melee, reach 30', 'per member'],
        ['Defence: Health: 50 [game, locked] | Armor: Test Armor', 'per member'],
        ['Produces: Helpers: 1 | Members: listed under Members', undefined],
      ],
    );
  });

  test('a value written as an arithmetic call, or a macro standing for one, reads as its number', async () => {
    const cards = buildOverview(await build(UNIT.replace('Speed = 30', 'Speed = #MULTIPLY( TEST_SPEED 2 )'), [], { TEST_SPEED: '15' }));

    assert.deepStrictEqual(findCard(cards, 'movement'), 'Movement: Normal: Speed 30 [mod]');
  });
});

suite('Overview value edits', () => {
  test('an inherited value set here is added to the object itself, and changed in the parent only when asked', async () => {
    const graph = await buildChild(false);
    const value = findValue(buildOverview(graph), 'text', 'DisplayName');

    assert.deepStrictEqual(
      listWriteChoices(value, { title: 'TestChild', isReadOnly: false }).map((choice) => [choice.target, choice.label, choice.initial, choice.refusal]),
      [
        ['here', 'Set here only', 'OBJECT:TestUnit', undefined],
        ['parent', 'Change in parent TestUnit', 'OBJECT:TestUnit', undefined],
      ],
    );
    assert.deepStrictEqual(planValueWrite(graph, value, 'here', 'OBJECT:TestChild'), {
      kind: 'edit',
      action: { kind: 'object', action: { kind: 'addField', block: 0, keyword: 'DisplayName', value: 'OBJECT:TestChild' } },
    });
    assert.deepStrictEqual(planValueWrite(graph, value, 'parent', 'OBJECT:Other'), {
      kind: 'edit',
      action: { kind: 'field', node: value.node, action: { kind: 'setField', line: value.line, value: 'OBJECT:Other' } },
    });
  });

  test("an inherited value from the game's files can be set here, its parent's change refused with the reason", async () => {
    const value = findValue(buildOverview(await buildChild(true)), 'text', 'DisplayName');

    assert.deepStrictEqual(
      listWriteChoices(value, { title: 'TestChild', isReadOnly: false }).map((choice) => [choice.target, Boolean(choice.refusal)]),
      [
        ['here', false],
        ['parent', true],
      ],
    );
  });

  test('a value written as a macro shows its number and offers to set it here only or change the macro for all its users', async () => {
    const macro = { name: 'TEST_HEALTH', value: '200', uses: 12, path: 'data/ini/macros.ini', isReadOnly: false };
    const graph = await build(UNIT.replace('MaxHealth = 200', 'MaxHealth = TEST_HEALTH'), [], { TEST_HEALTH: '200' });
    const value = findValue(buildOverview(graph, { ...NO_FACTS, macros: { test_health: macro } }), 'defence', 'MaxHealth');
    const object = { title: 'TestUnit', isReadOnly: false };

    assert.deepStrictEqual([value.shown, value.macro?.name], ['200', 'TEST_HEALTH']);
    assert.deepStrictEqual(
      listWriteChoices(value, object).map((choice) => [choice.target, choice.label, choice.initial]),
      [
        ['here', 'Set here only', '200'],
        ['macro', 'Change TEST_HEALTH for all 12 users', '200'],
      ],
    );
    assert.deepStrictEqual(planValueWrite(graph, value, 'macro', '260'), { kind: 'macro', name: 'TEST_HEALTH', value: '260', shownValue: '200' });
    assert.deepStrictEqual(planValueWrite(graph, value, 'here', '260'), {
      kind: 'edit',
      action: { kind: 'object', action: { kind: 'setField', line: value.line, value: '260' } },
    });
    assert.match(listWriteChoices({ ...value, macro: { ...macro, isReadOnly: true } }, object)[1].refusal ?? '', /game's files/);
  });

  test("a macro's new value replaces only its value, keeping its name, spacing and comment", () => {
    const lines = ['#define TEST_HEALTH   200 ; a soldier'];
    const [macro] = parseSageIni(lines, schema).macros;

    assert.deepStrictEqual(planMacroEdit(lines, macro, '260'), { kind: 'edit', edit: { line: 0, remove: 1, insert: ['#define TEST_HEALTH   260 ; a soldier'] } });
    assert.strictEqual(planMacroEdit(lines, macro, '1 ; 2').kind, 'refused');
  });
});
