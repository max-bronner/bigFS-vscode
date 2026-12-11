import * as assert from 'assert';
import type { Uri } from 'vscode';
import { AGENT_TOOL_CATALOGUE } from '../../services/agentTools/agentToolCatalogue';
import type { AgentToolContext } from '../../services/agentTools/agentTool';
import { createObjectToolServices } from '../../services/agentTools/objectToolServices';
import type { ObjectEditCall } from '../../services/agentTools/objectToolServices';
import { runAgentTool } from '../../services/agentTools/runAgentTool';
import type { ArchiveSource } from '../../services/archives/archiveSource';
import { createFixtureContext, makeToken, resetContents, written } from './agentToolFixtures';
import { createLooseModContext } from './looseModFixtures';
import { createFakeEditorWorkspace } from './fakeEditorWorkspace';
import { loadSageIniSchema } from './loadSageIniSchema';
import { requireWithVscode } from './requireWithVscode';

const schema = loadSageIniSchema();

const UNIT = [
  '#define TESTUNIT_HEALTH 300',
  '',
  'Object TestUnit',
  '  DisplayName = OBJECT:TestUnit',
  '  KindOf = INFANTRY',
  '  CommandSet = TestUnitCommandSet',
  '  WeaponSet',
  '    Conditions = None',
  '    Weapon = PRIMARY TestSword',
  '  End',
  '  Body = ActiveBody ModuleTag_Body',
  '    MaxHealth = TESTUNIT_HEALTH',
  '  End',
  '  Behavior = MaxHealthUpgrade ModuleTag_HealthUp',
  '    TriggeredBy = Upgrade_TestArmor',
  '    AddMaxHealth = 50',
  '  End',
  'End',
  '',
].join('\n');

const GAME = {
  '/game/data/ini/object/unit.ini': UNIT,
  '/game/data/ini/weapon.ini': ['Weapon TestSword', '  AttackRange = 10', 'End', 'Weapon TestBow', '  AttackRange = 20', 'End', ''].join('\n'),
  '/game/data/ini/upgrade.ini': ['Upgrade Upgrade_TestArmor', '  Type = PLAYER', 'End', ''].join('\n'),
  '/game/data/ini/commandbutton.ini': ['CommandButton Command_TestArmor', '  Command = PLAYER_UPGRADE', '  Upgrade = Upgrade_TestArmor', 'End', ''].join('\n'),
  '/game/data/ini/commandset.ini': ['CommandSet TestUnitCommandSet', '  1 = Command_TestArmor', 'End', ''].join('\n'),
};

const ELITE = ['ChildObject TestElite TestUnit', '  DisplayName = OBJECT:TestElite', 'End', ''].join('\n');

const createWorkspace = (files: Record<string, string> = {}) => {
  const workspace = createFakeEditorWorkspace({ ...GAME, '/mod/data/ini/object/elite.ini': ELITE, ...files }, schema, { mod: '/mod', game: '/game' });
  /* eslint-disable @typescript-eslint/no-require-imports */
  const loaded = requireWithVscode(workspace.vscode, () => ({
    command: require('../../features/objectGraph/objectEditCommand') as typeof import('../../features/objectGraph/objectEditCommand'),
    places: require('../../services/ini/describeGraphPlace') as typeof import('../../services/ini/describeGraphPlace'),
    texts: require('../../services/ini/workspaceText') as typeof import('../../services/ini/workspaceText'),
  }));
  /* eslint-enable @typescript-eslint/no-require-imports */

  loaded.command.registerObjectEditCommand(
    workspace.documents as never,
    workspace.index as never,
    workspace.archives as never,
    workspace.gameView as never,
    { findUri: async () => undefined } as never,
  );

  const sources = workspace.archives.getSources().map((source) => ({ ...source, external: source.base })) as unknown as ArchiveSource[];
  const [mod] = sources;
  const calls: ObjectEditCall[] = [];
  const objects = createObjectToolServices({
    index: workspace.index as never,
    locator: { findUri: async () => undefined },
    getSchema: async () => schema,
    createParses: () => loaded.texts.createParseCache(workspace.documents as never),
    describePlace: (uri, line, thisFile) => loaded.places.describeGraphPlace(workspace.archives as never, uri, line, thisFile),
    runCommand: async (command, request) => {
      calls.push(request as ObjectEditCall);
      return workspace.runCommand(command, request);
    },
  });
  const context: AgentToolContext = {
    ...createFixtureContext({ objects }),
    getSources: () => sources,
    getStack: (from) => (from.path.startsWith('/mod') ? sources : sources.slice(1)),
    index: workspace.index as never,
    describeFile: (uri: Uri) => ({ container: 'fake', gamePath: uri.path, address: uri.path }),
    listWriteTargets: () => [{ kind: 'folder', fsPath: '/mod', label: 'mod', source: mod, isKept: true }],
  };

  return { workspace, context, calls };
};

const tool = (name: string) => AGENT_TOOL_CATALOGUE.find((each) => each.name === name)!;

const call = (context: AgentToolContext, name: string, input: unknown) => runAgentTool(tool(name), input, context, makeToken());

suite('Agent tools: objects', () => {
  test("describes an object's Overview with each value's field, its macro and the upgrade that changes it", async () => {
    const { context } = createWorkspace();
    const { text, isError } = await call(context, 'bigfs_describeObject', { name: 'TestUnit', folder: 'game' });

    assert.strictEqual(isError, false, text);
    assert.match(text, /^Object TestUnit {2}\/game\/data\/ini\/object\/unit\.ini:3 \(game file/m);
    assert.match(text, /300 \[MaxHealth, written as TESTUNIT_HEALTH, macro TESTUNIT_HEALTH = 300 in \/game\/data\/ini\/object\/unit\.ini \(game file\), \d+ uses, changed by Test Armor: \+50 health\]/);
  });

  test("says a ChildObject's value is inherited from its parent, and lists its lineage and graph", async () => {
    const { context } = createWorkspace();
    const { text } = await call(context, 'bigfs_describeObject', { name: 'TestElite', view: 'all', folder: 'mod' });

    assert.match(text, /300 \[MaxHealth, inherited from TestUnit, written as TESTUNIT_HEALTH/);
    assert.match(text, /^ChildObject TestElite builds on TestUnit, writing 1 fields and modules in place of the parent's\.$/m);
    assert.match(text, /^ {2}1\. Object TestUnit {2}\/game\/data\/ini\/object\/unit\.ini:3 \(game file/m);
    assert.match(text, /^- definition Object TestUnit {2}\/game\/data\/ini\/object\/unit\.ini:3/m);
    assert.match(text, /^ {4}parent = TestUnit -> Object$/m);
  });

  test('answers for one field where its value comes from, its macro and what changes it', async () => {
    const { context } = createWorkspace();
    const { text } = await call(context, 'bigfs_describeObject', { name: 'TestElite', field: 'maxhealth', folder: 'mod' });

    assert.match(text, /^maxhealth: 1 place writes it/m);
    assert.match(text, /^- 300 \(written as TESTUNIT_HEALTH\): inherited from TestUnit {2}\/game\/data\/ini\/object\/unit\.ini:12/m);
    assert.match(text, /^ {4}macro TESTUNIT_HEALTH = 300, defined in \/game\/data\/ini\/object\/unit\.ini \(game file\)/m);
    assert.match(text, /^ {4}changed by: Test Armor: \+50 health$/m);
  });

  test('says which value the game uses when a ChildObject overrides its parent', async () => {
    const { context } = createWorkspace({ '/mod/data/ini/object/elite.ini': ELITE.replace('End', '  KindOf = CAVALRY\nEnd') });
    const { text } = await call(context, 'bigfs_describeObject', { name: 'TestElite', field: 'KindOf', folder: 'mod' });

    assert.match(text, /^- CAVALRY: written in TestElite itself \(the value the game uses\)/m);
    assert.match(text, /^- INFANTRY: inherited from TestUnit \(overridden by TestElite\)/m);
  });

  test('refuses an object the load order does not define, naming near names', async () => {
    const { context } = createWorkspace();
    const described = await call(context, 'bigfs_describeObject', { name: 'TestUnitt' });
    const edited = await call(context, 'bigfs_editObject', { action: 'ownFile', object: 'TestUnitt', dryRun: true });

    assert.deepStrictEqual([described.isError, edited.isError], [true, true]);
    assert.match(described.text, /No object named "TestUnitt" in the load order of mod\. Near names: TestUnit/);
    assert.match(edited.text, /No object named "TestUnitt"/);
  });

  test("plans the own version of the object's game file in a dry run and writes nothing", async () => {
    const { workspace, context, calls } = createWorkspace();
    const { text, isError } = await call(context, 'bigfs_editObject', { action: 'ownFile', object: 'TestUnit', dryRun: true });

    assert.strictEqual(isError, false, text);
    assert.match(text, /^Dry run of "Make the file of TestUnit your own": nothing was written\. Files it would touch \(1\):\n {2}create \/mod\/data\/ini\/object\/unit\.ini$/m);
    assert.deepStrictEqual(calls.map((each) => [each.action, each.dryRun, each.target.fsPath]), [['ownFile', true, '/mod']]);
    assert.deepStrictEqual(workspace.createdFiles, []);
    assert.strictEqual(workspace.getText('/mod/data/ini/object/unit.ini'), undefined);
  });

  test('a real run writes what the dry run planned, through the same action', async () => {
    const { workspace, context } = createWorkspace();
    const { text, isError } = await call(context, 'bigfs_editObject', { action: 'ownFile', object: 'TestUnit' });

    assert.strictEqual(isError, false, text);
    assert.deepStrictEqual(workspace.createdFiles, ['/mod/data/ini/object/unit.ini']);
    assert.match(text, /^ {2}create \/mod\/data\/ini\/object\/unit\.ini$/m);
  });

  test('plans a copy of a definition into the mod under a new name, and with rewire the object file it rewires', async () => {
    const { workspace, context } = createWorkspace({ '/mod/data/ini/object/unit.ini': UNIT });
    const copied = await call(context, 'bigfs_editObject', { action: 'copyDefinition', kind: 'Weapon', definition: 'TestBow', name: 'Mod_TestBow', dryRun: true });
    const rewired = await call(context, 'bigfs_editObject', {
      action: 'copyDefinition',
      object: 'TestUnit',
      kind: 'Weapon',
      definition: 'TestSword',
      name: 'Mod_TestSword',
      rewire: true,
      dryRun: true,
    });

    assert.match(copied.text, /Files it would touch \(1\):\n {2}create \/mod\/data\/ini\/weapon\.ini$/m);
    assert.match(rewired.text, /^ {2}change \/mod\/data\/ini\/object\/unit\.ini$/m);
    assert.match(rewired.text, /^ {2}create \/mod\/data\/ini\/weapon\.ini$/m);
    assert.deepStrictEqual(workspace.createdFiles, []);
    assert.strictEqual(workspace.getText('/mod/data/ini/object/unit.ini'), UNIT);
  });

  test('plans a new definition of a kind where the game loads that kind', async () => {
    const { workspace, context } = createWorkspace();
    const { text, isError } = await call(context, 'bigfs_editObject', { action: 'createDefinition', kind: 'weapon', name: 'Mod_NewWeapon', dryRun: true });

    assert.strictEqual(isError, false, text);
    assert.match(text, /^ {2}create \/mod\/data\/ini\/weapon\.ini$/m);
    assert.deepStrictEqual(workspace.createdFiles, []);
  });

  test("plans a rename of the mod's object and leaves its file as it is in a dry run", async () => {
    const { workspace, context } = createWorkspace();
    const { text, isError } = await call(context, 'bigfs_editObject', { action: 'renameDefinition', object: 'TestElite', name: 'TestVeteran', dryRun: true });

    assert.strictEqual(isError, false, text);
    assert.match(text, /^ {2}change \/mod\/data\/ini\/object\/elite\.ini$/m);
    assert.strictEqual(workspace.getText('/mod/data/ini/object/elite.ini'), ELITE);

    const renamed = await call(context, 'bigfs_editObject', { action: 'renameDefinition', object: 'TestElite', name: 'TestVeteran' });

    assert.strictEqual(renamed.isError, false, renamed.text);
    assert.strictEqual(workspace.getText('/mod/data/ini/object/elite.ini'), ELITE.replace('TestElite', 'TestVeteran'));
  });

  test("plans an upgrade on the mod's own object: the upgrade, its button, the module and the command set", async () => {
    const { workspace, context } = createWorkspace({ '/mod/data/ini/object/unit.ini': UNIT });
    const { text, isError } = await call(context, 'bigfs_editObject', {
      action: 'addUpgrade',
      object: 'TestUnit',
      name: 'Sharp Blades',
      module: 'ArmorUpgrade',
      dryRun: true,
    });

    assert.strictEqual(isError, false, text);
    assert.match(text, /^ {2}change \/mod\/data\/ini\/object\/unit\.ini$/m);
    assert.match(text, /^ {2}create \/mod\/data\/ini\/upgrade\.ini$/m);
    assert.match(text, /^ {2}create \/mod\/data\/ini\/commandbutton\.ini$/m);
    assert.match(text, /^ {2}create \/mod\/data\/ini\/commandset\.ini$/m);
    assert.match(text, /^Once written: Added Sharp Blades as button 2./m);
    assert.deepStrictEqual(workspace.createdFiles, []);
    assert.strictEqual(workspace.getText('/mod/data/ini/object/unit.ini'), UNIT);
  });

  test("refuses an upgrade on an object in the game's files, which is read-only until owned", async () => {
    const { context } = createWorkspace();
    const { text, isError } = await call(context, 'bigfs_editObject', { action: 'addUpgrade', object: 'TestUnit', name: 'Sharp Blades', dryRun: true });

    assert.strictEqual(isError, true);
    assert.match(text, /^Nothing written: TestUnit is read-only: edit it in your mod first$/);
  });

  test('refuses a place to write that is not a mod folder or mod archive', async () => {
    const { context, calls } = createWorkspace();
    const { text, isError } = await call(context, 'bigfs_editObject', { action: 'ownFile', object: 'TestUnit', target: 'game', dryRun: true });

    assert.strictEqual(isError, true);
    assert.match(text, /No place to write is called "game"\. The places are: mod\. Game installs and the archives a game ships are never written\./);
    assert.deepStrictEqual(calls, []);
  });

  test('refuses a rename that would leave names in game files broken unless told to', async () => {
    const { workspace, context } = createWorkspace();

    workspace.index.findReferences = (() => [
      { uri: workspace.toUri('/game/data/ini/object/other.ini'), line: 0, start: 0, end: 9 },
    ]) as never;

    const refused = await call(context, 'bigfs_editObject', { action: 'renameDefinition', object: 'TestElite', name: 'TestVeteran', dryRun: true });
    const left = await call(context, 'bigfs_editObject', { action: 'renameDefinition', object: 'TestElite', name: 'TestVeteran', leaveBroken: true, dryRun: true });

    assert.strictEqual(refused.isError, true);
    assert.match(refused.text, /1 names in the game's files keep TestElite/);
    assert.strictEqual(left.isError, false, left.text);
    assert.deepStrictEqual(workspace.questions, []);
  });

  test('says which input an action lacks', async () => {
    const { context } = createWorkspace();
    const { text, isError } = await call(context, 'bigfs_editObject', { action: 'copyDefinition', name: 'Mod_TestBow', kind: 'Weapon' });

    assert.strictEqual(isError, true);
    assert.match(text, /copyDefinition needs definition=<the name to copy>\./);
  });

  test("plans an ability on the mod's own object: its power, its button in the command set, the module and its effect", async () => {
    const { workspace, context, calls } = createWorkspace({
      '/mod/data/ini/object/unit.ini': UNIT,
      '/game/data/ini/specialpower.ini': ['SpecialPower SpecialAbilityTestShout', '  Enum = SPECIAL_GENERAL_ABILITY', 'End', ''].join('\n'),
      '/game/data/ini/attributemodifier.ini': ['ModifierList TestShoutModifier', '  Category = LEADERSHIP', 'End', ''].join('\n'),
    });
    const { text, isError } = await call(context, 'bigfs_editObject', { action: 'addAbility', object: 'TestUnit', name: 'War Cry', effect: 'boost', dryRun: true });

    assert.strictEqual(isError, false, text);
    assert.deepStrictEqual(calls.map((each) => [each.action, each.ability]), [['addAbility', { name: 'War Cry', effect: 'boost' }]]);
    assert.match(text, /^ {2}change \/mod\/data\/ini\/object\/unit\.ini$/m);
    assert.match(text, /^ {2}create \/mod\/data\/ini\/specialpower\.ini$/m);
    assert.match(text, /^ {2}create \/mod\/data\/ini\/commandset\.ini$/m);
    assert.match(text, /^Once written: .*War Cry/m);
    assert.deepStrictEqual(workspace.createdFiles, []);
  });

  test('compares two objects as the game composes them, field by field', async () => {
    const { text, isError } = await call(createFixtureContext(), 'bigfs_describeObject', { name: 'Pikeman', view: 'compare', compareWith: 'ElitePikeman' });

    assert.strictEqual(isError, false, text);
    assert.match(text, /^Pikeman \| ElitePikeman, composed with their parents: 2 fields differ of \d+\.$/m);
    assert.match(text, /^Bogus: \(not written\) \| 1$/m);
    assert.match(text, /^WeaponSet > Weapon: PRIMARY PikeSpear \| PRIMARY MissingSpear$/m);
  });
});

suite('Agent tools: command set buttons', () => {
  teardown(resetContents);

  const FILES = {
    'data/ini/commandbutton.ini': ['CommandButton Command_TestA', '  Command = SPECIAL_POWER', 'End', '', 'CommandButton Command_TestB', '  Command = SPECIAL_POWER', 'End', ''].join('\n'),
    'data/ini/commandset.ini': ['CommandSet TestSet', '  1 = Command_TestA', '  3 = Command_TestB', 'End', ''].join('\n'),
  };
  const SET = 'file:/games/mymod/data/ini/commandset.ini';
  const text = () => Buffer.from(written.get(SET) ?? []).toString('latin1');
  const edit = (input: Record<string, unknown>) => call(createLooseModContext(FILES), 'bigfs_editObject', { kind: 'CommandSet', definition: 'TestSet', ...input });

  test('placeButton puts a button into the first free slot, through a checked INI edit (key test)', async () => {
    const context = createLooseModContext({
      ...FILES,
      'data/ini/commandset.ini': ['CommandSet TestSet', '  1 = Command_TestA', 'End', ''].join('\n'),
    });
    const placed = await call(context, 'bigfs_editObject', { action: 'placeButton', kind: 'CommandSet', definition: 'TestSet', button: 'Command_TestB' });

    assert.strictEqual(placed.isError, false, placed.text);
    assert.match(placed.text, /^Moved Command_TestB into slot 2 of TestSet\./m);
    assert.match(placed.text, /^Change \d+: bigfs_revertChange/m);
    assert.match(text(), /CommandSet TestSet\n {2}1 = Command_TestA\n {2}2 = Command_TestB\nEnd/);
  });

  test('moveButton swaps with the button already there, and removeButton empties the slot', async () => {
    const moved = await edit({ action: 'moveButton', slot: 1, toSlot: 3 });

    assert.strictEqual(moved.isError, false, moved.text);
    assert.match(text(), /CommandSet TestSet\n {2}1 = Command_TestB\n {2}3 = Command_TestA\nEnd/);

    resetContents();

    const removed = await edit({ action: 'removeButton', button: 'Command_TestB' });

    assert.strictEqual(removed.isError, false, removed.text);
    assert.doesNotMatch(text(), /Command_TestB/);
    assert.match(text(), /1 = Command_TestA/);
  });

  test('placeButton refuses a taken slot, a button already in the set and one no CommandButton defines', async () => {
    assert.match((await edit({ action: 'placeButton', button: 'Command_TestB', slot: 1 })).text, /holds Command_TestB in slot 3 already/);
    assert.match((await edit({ action: 'placeButton', button: 'Command_Nope' })).text, /No CommandButton named "Command_Nope"/);
    assert.match((await edit({ action: 'placeButton', button: 'Command_TestA', slot: 3 })).text, /holds Command_TestA in slot 1 already/);
    assert.match((await edit({ action: 'moveButton', slot: 2, toSlot: 4 })).text, /Slot 2 of TestSet is empty/);
  });
});

