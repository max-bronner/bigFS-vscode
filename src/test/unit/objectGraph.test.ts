import * as assert from 'assert';
import { buildObjectGraph, canAddContent, findGraphPort } from '../../game/objects/objectGraph';
import type { GraphPlace, ObjectGraph, ResolvedDefinition } from '../../game/objects/objectGraph';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { loadSageIniSchema } from './loadSageIniSchema';

const schema = loadSageIniSchema();

const UNIT = `#define TEST_SET TestCommandSet

Object TestUnit
  CommandSet = TEST_SET ; the buttons
  WeaponSet
    Conditions = None
    Weapon = PRIMARY TestSword
    Weapon = SECONDARY TestBow
  End
  Body = ActiveBody ModuleTag_Body
    MaxHealth = 100
  End
  Behavior = AutoHealBehavior ModuleTag_Heal
    TriggeredBy = Upgrade_A Upgrade_B
  End
  Behavior = SpawnBehavior ModuleTag_Spawn
    SpawnTemplateName = TestSpawn
  End
End
`;

const LIBRARY = `Weapon TestSword
  ProjectileObject = TestArrow
  FireFX = FX_Swing
End
Weapon TestBow
  FireFX = FX_Swing
End
Upgrade Upgrade_A
  Type = PLAYER
End
CommandSet TestCommandSet
  1 = Command_A
End
FXList FX_Swing
End
Object TestSpawn
  CommandSet = TestCommandSet
  BuildVariations = TestUnit
End
`;

const place = (path: string, line = 0): GraphPlace => ({
  uri: `file:///${path}`,
  line,
  kind: 'looseFile',
  path,
  isReadOnly: false,
});

const read = (text: string) => {
  const lines = text.split('\n');

  return { lines, parsed: parseSageIni(lines, schema) };
};

const library = read(LIBRARY);
const unit = read(UNIT);

const resolve = (namespace: string, name: string): Promise<ResolvedDefinition | undefined> => {
  const block = library.parsed.blocks.find(
    (each) =>
      each.keyword.toLowerCase() === namespace.toLowerCase() &&
      each.name?.split(/\s+/)[0].toLowerCase() === name.toLowerCase(),
  );

  return Promise.resolve(
    block && {
      name: block.name!.split(/\s+/)[0],
      keyword: block.keyword,
      place: place('library.ini', block.startLine),
      ...library,
    },
  );
};

const build = (options: { expanded?: string[]; maxNodes?: number; maxDepth?: number; isReadOnly?: boolean; pinned?: string[] } = {}) =>
  buildObjectGraph({
    schema,
    ...unit,
    line: 2,
    place: { ...place('unit.ini'), isReadOnly: options.isReadOnly ?? false },
    resolveMacro: (name) => (name === 'TEST_SET' ? 'TestCommandSet' : undefined),
    resolve: options.isReadOnly
      ? async (namespace, name) => {
          const found = await resolve(namespace, name);

          return found && { ...found, place: { ...found.place, isReadOnly: true } };
        }
      : resolve,
    expanded: new Set(options.expanded ?? []),
    maxNodes: options.maxNodes,
    maxDepth: options.maxDepth,
    pinned: options.pinned,
  }).then((built) => built!.graph);

const wiresFrom = (graph: ObjectGraph, nodeId: string) =>
  graph.wires
    .filter((wire) => wire.from.startsWith(`${nodeId}/`))
    .map((wire) => `${findGraphPort(graph, wire.from)?.port.name ?? wire.from} > ${wire.to}`);

suite('Object graph', () => {
  test('a slot reference wires its name, never the slot word, and a list wires each name', async () => {
    const graph = await build();

    assert.deepStrictEqual(
      [...wiresFrom(graph, 'module:weaponset'), ...wiresFrom(graph, 'module:tag:moduletag_heal')],
      [
        'TestSword > def:weapon:testsword',
        'TestBow > def:weapon:testbow',
        'Upgrade_A > def:upgrade:upgrade_a',
        'Upgrade_B > missing:upgrade:upgrade_b',
      ],
    );
  });

  test('each block hangs from the object slot of its keyword, numbered in file order', async () => {
    const graph = await build();

    assert.deepStrictEqual(
      graph.wires
        .filter((wire) => wire.kind === 'module')
        .map((wire) => `${wire.from} > ${graph.nodes.find((node) => node.id === wire.to)?.order}`),
      ['object/slot:weaponset > 1', 'object/slot:body > 2', 'object/slot:behavior > 3', 'object/slot:behavior > 4'],
    );
  });

  test('a name written as a macro is locked and wired to what the macro stands for', async () => {
    const graph = await build();
    const [port] = graph.nodes[0].rows.find((row) => row.keyword === 'CommandSet')!.ports;

    assert.deepStrictEqual(
      [port.target, Boolean(port.locked)],
      ['def:commandset:testcommandset', true],
    );
  });

  test('names two hops out load only once expanded', async () => {
    const before = await build();
    const port = findGraphPort(before, 'def:weapon:testsword/firefx#0/0')!.port;
    const after = await build({ expanded: [port.targetKey] });

    assert.deepStrictEqual(
      [port.target, findGraphPort(after, port.id)?.port.target],
      [undefined, 'def:fxlist:fx_swing'],
    );
  });

  test('a definition that names the object back ends on the object node', async () => {
    const graph = await build();
    const spawn = graph.nodes.find((node) => node.id === 'def:object:testspawn')!;

    assert.deepStrictEqual(
      spawn.rows.map((row) => row.ports[0].target),
      ['def:commandset:testcommandset', 'object'],
    );
  });

  test('a definition whose resolved line now holds another block is not loaded from it', async () => {
    const bow = library.parsed.blocks.find((block) => block.name === 'TestBow')!;
    const graph = await buildObjectGraph({
      schema,
      ...unit,
      line: 2,
      place: place('unit.ini'),
      resolveMacro: () => undefined,
      resolve: async (namespace, name) =>
        name === 'TestSword'
          ? { name, keyword: 'Weapon', place: place('library.ini', bow.startLine), ...library }
          : resolve(namespace, name),
      expanded: new Set(),
    });
    const sword = findGraphPort(graph!.graph, 'module:weaponset/weapon#0/0')!.port;

    assert.deepStrictEqual(
      [sword.target, graph!.graph.nodes.some((node) => node.id === 'def:weapon:testsword')],
      [undefined, false],
    );
  });

  test('a cap on nodes stops loading and says so', async () => {
    const graph = await build({ maxNodes: 7 });

    assert.deepStrictEqual([graph.nodes.length, graph.cut.nodes], [7, true]);
  });

  test('a read-only place locks every port and offers no field to add', async () => {
    const graph = await build({ isReadOnly: true });
    const ports = graph.nodes.flatMap((node) => node.rows.flatMap((row) => row.ports));

    assert.ok(ports.length > 5);
    assert.deepStrictEqual(
      [ports.every((port) => /read-only/.test(port.locked ?? '')), graph.nodes.some((node) => canAddContent(graph, node))],
      [true, false],
    );
  });

  test('a name past the depth limit is not loaded however it was expanded, and the graph says so', async () => {
    const before = await build({ maxDepth: 1 });
    const port = findGraphPort(before, 'def:weapon:testsword/firefx#0/0')!.port;
    const after = await build({ maxDepth: 1, expanded: [port.targetKey] });

    assert.deepStrictEqual(
      [before.cut.depth, findGraphPort(after, port.id)?.port.target, after.cut.depth],
      [false, undefined, true],
    );
  });

  test('a macro that stands for an undefined name ends on a missing node named as the macro stands', async () => {
    const built = await buildObjectGraph({
      schema,
      ...unit,
      line: 2,
      place: place('unit.ini'),
      resolveMacro: (name) => (name === 'TEST_SET' ? 'NoSuchSet' : undefined),
      resolve,
      expanded: new Set(),
    });
    const missing = built!.graph.nodes.find((node) => node.kind === 'missing' && node.namespace === 'CommandSet');

    assert.deepStrictEqual([missing?.id, missing?.title], ['missing:commandset:nosuchset', 'NoSuchSet']);
  });

  test('an untagged block keeps its node id when its first field is edited, and blocks alike in keyword, type and first field get ids of their own', async () => {
    const text = (sets: string[]) =>
      ['Object TestUnit', ...sets.flatMap((conditions) => ['  WeaponSet', `    Conditions = ${conditions}`, '  End']), 'End'];
    const idsOf = async (lines: string[]) => {
      const built = await buildObjectGraph({
        schema,
        lines,
        parsed: parseSageIni(lines, schema),
        line: 0,
        place: place('unit.ini'),
        resolveMacro: () => undefined,
        resolve,
        expanded: new Set(),
      });

      return built!.graph.nodes.filter((node) => node.kind === 'module').map((node) => node.id);
    };
    const alike = await idsOf(text(['None', 'None']));

    assert.deepStrictEqual(
      [new Set(alike).size, await idsOf(text(['PLAYER_UPGRADE', 'None']))],
      [2, alike],
    );
  });

  test('a count written as a macro or an arithmetic call is no name, and draws no missing node', async () => {
    const lines = [
      'Object TestUnit',
      '  Behavior = TransportContain ModuleTag_Payload',
      '    InitialPayload = TestSpawn HORDE_SIZE',
      '    InitialPayload = TestSpawn #MULTIPLY( HORDE_SIZE 2 )',
      '  End',
      'End',
    ];
    const built = await buildObjectGraph({
      schema,
      lines,
      parsed: parseSageIni(lines, schema),
      line: 0,
      place: place('unit.ini'),
      resolveMacro: (name) => (name === 'HORDE_SIZE' ? '15' : undefined),
      resolve,
      expanded: new Set(),
    });
    const graph = built!.graph;

    assert.deepStrictEqual(
      [wiresFrom(graph, 'module:tag:moduletag_payload'), graph.nodes.filter((node) => node.kind === 'missing').map((node) => node.title)],
      [['TestSpawn > def:object:testspawn', 'TestSpawn > def:object:testspawn'], []],
    );
  });

  test('a pinned definition nothing names is drawn one hop out with no wire to it; one the object names is drawn as named', async () => {
    const graph = await build({ pinned: ['upgrade:upgrade_a', 'fxlist:fx_swing', 'weapon:testsword', 'weapon:nothing'] });
    const pinned = graph.nodes.filter((node) => node.isPinned).map((node) => [node.id, node.depth]);

    assert.deepStrictEqual(pinned, [['def:fxlist:fx_swing', 1]]);
    assert.ok(!graph.wires.some((wire) => wire.to === 'def:fxlist:fx_swing'));
    assert.ok(!graph.nodes.find((node) => node.id === 'def:weapon:testsword')?.isPinned);
  });
});
