import * as assert from 'assert';
import { buildObjectGraph, findGraphPort, listNodeSections } from '../../game/objects/objectGraph';
import type { GraphPlace, ObjectGraph, ResolvedDefinition } from '../../game/objects/objectGraph';
import { findGraphRootBlock, isPowerRoot, pickGraphUsers } from '../../game/objects/graphRoots';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { chooseRootLevel } from '../../webview/objectGraph/rootLevel';
import { loadSageIniSchema } from './loadSageIniSchema';

const schema = loadSageIniSchema();

const POWERS = `SpecialPower SpellTest
  ReloadTime = 1000
End
`;

const LIBRARY = `CommandButton Command_SpellTest
  Command = SPECIAL_POWER
  SpecialPower = SpellTest
End
Object SpellTestCaster
  Behavior = OCLSpecialPower ModuleTag_Spell
    SpecialPowerTemplate = SpellTest
    OCL = OCL_SpellTest
  End
  Behavior = SpawnBehavior ModuleTag_Spawn
    SpawnTemplateName = TestSpawn
  End
End
ObjectCreationList OCL_SpellTest
  CreateObject
    ObjectNames = SpellTestCaster
  End
End
Object TestSpawn
End
CommandSet SpellTestSet
  1 = Command_SpellTest
  2 = Command_Other
End
CommandButton Command_Other
  Command = SPECIAL_POWER
End
`;

const place = (path: string, line = 0): GraphPlace => ({ uri: `file:///${path}`, line, kind: 'looseFile', path, isReadOnly: false });

const read = (text: string) => {
  const lines = text.split('\n');

  return { lines, parsed: parseSageIni(lines, schema) };
};

const powers = read(POWERS);
const library = read(LIBRARY);

const findInLibrary = (keyword: string, name: string): ResolvedDefinition | undefined => {
  const block = library.parsed.blocks.find(
    (each) => each.keyword.toLowerCase() === keyword.toLowerCase() && each.name?.split(/\s+/)[0].toLowerCase() === name.toLowerCase(),
  );

  return block && { name: block.name!.split(/\s+/)[0], keyword: block.keyword, place: place('library.ini', block.startLine), ...library };
};

const build = (users: ResolvedDefinition[], moreUsers?: number) =>
  buildObjectGraph({
    schema,
    ...powers,
    line: 0,
    place: place('powers.ini'),
    resolveMacro: () => undefined,
    resolve: (namespace, name) => Promise.resolve(findInLibrary(namespace, name)),
    expanded: new Set(),
    users,
    moreUsers,
  }).then((built) => built!.graph);

const USERS = [findInLibrary('CommandButton', 'Command_SpellTest')!, findInLibrary('Object', 'SpellTestCaster')!];

const listWires = (graph: ObjectGraph) =>
  graph.wires.map((wire) => `${findGraphPort(graph, wire.from)?.port.name ?? wire.from} > ${wire.to}`);

suite('Graph roots', () => {
  test('a special power is drawn with the button casting it, the module reacting to it and the OCL that module names', async () => {
    const graph = await build(USERS);

    assert.strictEqual(graph.keyword, 'SpecialPower');
    assert.deepStrictEqual(listWires(graph), [
      'SpellTest > object',
      'SpellTest > object',
      'OCL_SpellTest > def:objectcreationlist:ocl_spelltest',
      'SpellTestCaster > def:object:spelltestcaster',
    ]);
    assert.deepStrictEqual(
      graph.nodes.map((node) => `${node.id} ${node.depth}`),
      ['object 0', 'def:commandbutton:command_spelltest 1', 'def:object:spelltestcaster 1', 'def:objectcreationlist:ocl_spelltest 2'],
    );
  });

  test('a user shows the module that names the root, open, and leaves the others to the text, unloaded', async () => {
    const graph = await build(USERS);
    const caster = graph.nodes.find((node) => node.id === 'def:object:spelltestcaster')!;

    assert.deepStrictEqual(
      listNodeSections(caster).map((section) => `${section.id} ${section.isOpenByDefault}`),
      ['def:object:spelltestcaster/behavior#0 true'],
    );
    assert.deepStrictEqual([caster.nestedCount, caster.nestedLine], [1, 9]);
    assert.ok(!graph.nodes.some((node) => node.title === 'TestSpawn'));
  });

  test('a command set holding a button is wired to it without loading its other buttons', async () => {
    const graph = await buildObjectGraph({
      schema,
      ...library,
      line: 0,
      place: place('library.ini'),
      resolveMacro: () => undefined,
      resolve: (namespace, name) => Promise.resolve(findInLibrary(namespace, name)),
      expanded: new Set(),
      users: [findInLibrary('CommandSet', 'SpellTestSet')!],
    }).then((built) => built!.graph);

    assert.deepStrictEqual(listWires(graph), ['SpellTest > missing:specialpower:spelltest', 'Command_SpellTest > object']);
  });

  test('the users left out are counted on the cut', async () => {
    assert.strictEqual((await build(USERS.slice(0, 1), 3)).cut.users, 3);
    assert.strictEqual((await build(USERS)).cut.users, undefined);
  });

  test('the graph opens on a power, a button or an upgrade header as on an object', () => {
    const { parsed } = read(`Upgrade Upgrade_Test\n  Type = PLAYER\nEnd\nWeapon TestWeapon\nEnd\n`);

    assert.strictEqual(findGraphRootBlock(parsed, 0)?.keyword, 'Upgrade');
    assert.strictEqual(findGraphRootBlock(parsed, 3), undefined);
    assert.deepStrictEqual(['SpecialPower', 'CommandButton', 'Upgrade', 'Object'].map(isPowerRoot), [true, true, true, false]);
  });

  test('users are picked once each, buttons first, the root left out and the rest counted', () => {
    const user = (keyword: string, name: string, line: number) => ({ keyword, name, uri: 'file:///a.ini', line });
    const picked = pickGraphUsers(
      { keyword: 'SpecialPower', name: 'SpellTest' },
      [
        user('Object', 'Caster', 1),
        user('SpecialPower', 'spelltest', 5),
        user('CommandButton', 'Command_A', 9),
        user('Object', 'Caster', 1),
        user('Science', 'Science_A', 12),
        user('Object', 'Other', 20),
      ],
      3,
    );

    assert.deepStrictEqual(picked.users.map((each) => each.name), ['Command_A', 'Caster', 'Other']);
    assert.strictEqual(picked.more, 1);
  });

  test('a power opens on Detail and the next object gets its Overview back', () => {
    const power = chooseRootLevel({ level: 'overview', isOverviewSetAside: false }, 'SpecialPower');
    const object = chooseRootLevel(power, 'Object');

    assert.deepStrictEqual(power, { level: 'detail', isOverviewSetAside: true });
    assert.deepStrictEqual(object, { level: 'overview', isOverviewSetAside: false });
    assert.deepStrictEqual(chooseRootLevel({ level: 'detail', isOverviewSetAside: false }, 'Object'), { level: 'detail', isOverviewSetAside: false });
  });
});
