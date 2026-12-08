import * as assert from 'assert';
import { buildObjectGraph, listNodeRows } from '../../game/objects/objectGraph';
import type { BuiltObjectGraph, GraphPlace, ObjectGraph, ResolvedDefinition } from '../../game/objects/objectGraph';
import { findGraphFrames } from '../../game/objects/objectFrames';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { findFocusPath, keepRevealed, listFocusCrumbs, listPathPorts, pushFocusStep } from '../../webview/objectGraph/detailFocus';
import type { FocusStep } from '../../webview/objectGraph/detailFocus';
import { findSearchHits } from '../../webview/objectGraph/graphSearch';
import { loadSageIniSchema } from './loadSageIniSchema';

const schema = loadSageIniSchema();

const UNIT = `Object TestUnit
  CommandSet = TestCommandSet
  Body = ActiveBody ModuleTag_Body
    MaxHealth = 200
  End
  WeaponSet
    Conditions = None
    Weapon = PRIMARY TestSword
  End
  Behavior = SpecialPowerModule ModuleTag_Light
    SpecialPowerTemplate = SpecialAbilityTestLight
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
`;

const read = (text: string) => {
  const lines = text.split('\n');

  return { lines, parsed: parseSageIni(lines, schema) };
};

const place = (path: string, line: number): GraphPlace => ({ uri: `file:///${path}`, line, kind: 'looseFile', path, isReadOnly: false });

const build = async (expanded: string[] = []): Promise<ObjectGraph> => {
  const library = read(LIBRARY);
  const resolve = (namespace: string, name: string): Promise<ResolvedDefinition | undefined> => {
    const block = library.parsed.blocks.find(
      (each) => each.keyword.toLowerCase() === namespace.toLowerCase() && each.name?.toLowerCase() === name.toLowerCase(),
    );

    return Promise.resolve(block && { name, keyword: block.keyword, place: place('library.ini', block.startLine), ...library });
  };
  const built = (await buildObjectGraph({
    schema,
    ...read(UNIT),
    line: 0,
    place: place('unit.ini', 0),
    resolveMacro: () => undefined,
    resolve,
    expanded: new Set(expanded),
  })) as BuiltObjectGraph;

  return built.graph;
};

const buildWithButton = async () => {
  const graph = await build();
  const commandSet = graph.nodes.find((node) => node.title === 'TestCommandSet')!;

  return build(commandSet.rows.flatMap((row) => row.ports.map((port) => port.targetKey)));
};

const findId = (graph: ObjectGraph, title: string) => graph.nodes.find((node) => node.title === title)!.id;

const findPortTo = (graph: ObjectGraph, owner: string, target: string) =>
  listNodeRows(graph.nodes.find((node) => node.id === owner)!)
    .flatMap((row) => row.ports)
    .find((port) => port.target === target)!;

suite('Graph focus', () => {
  test('Detail shows the object, its blocks and what they name; a definition shows what it names only through a revealed port', async () => {
    const graph = await buildWithButton();
    const commandSet = findId(graph, 'TestCommandSet');
    const button = findId(graph, 'Command_TestLight');
    const port = findPortTo(graph, commandSet, button);
    const focused = keepRevealed(graph, new Set());
    const shownSet = focused.nodes.find((node) => node.id === commandSet)!;

    assert.deepStrictEqual(
      [
        graph.nodes.some((node) => node.id === button),
        focused.nodes.map((node) => node.title),
        focused.wires.some((wire) => wire.to === button),
        listNodeRows(shownSet).flatMap((row) => row.ports).find((each) => each.id === port.id)?.target,
      ],
      [true, ['TestUnit', 'ActiveBody', 'WeaponSet', 'SpecialPowerModule', 'TestCommandSet', 'TestSword', 'SpecialAbilityTestLight'], false, undefined],
    );
    assert.strictEqual(keepRevealed(graph, new Set([port.id])), graph);
  });

  test('Detail shows a pinned definition though nothing on the plane names it', async () => {
    const graph = await buildWithButton();
    const button = findId(graph, 'Command_TestLight');
    const pinned = { ...graph, nodes: graph.nodes.map((node) => (node.id === button ? { ...node, isPinned: true as const } : node)) };

    assert.ok(keepRevealed(pinned, new Set()).nodes.some((node) => node.id === button));
  });

  test('Detail keeps every node no port of which lost its target as the node given, so a drawing reuses its view', async () => {
    const graph = await buildWithButton();
    const commandSet = findId(graph, 'TestCommandSet');
    const focused = keepRevealed(graph, new Set());
    const isSame = (id: string) => focused.nodes.find((node) => node.id === id) === graph.nodes.find((node) => node.id === id);

    assert.deepStrictEqual(
      [isSame(commandSet), focused.nodes.filter((node) => node.id !== commandSet).every((node) => isSame(node.id))],
      [false, true],
    );
  });

  test("the path to a node runs from the object along the fewest wires, and its ports reveal it", async () => {
    const graph = await buildWithButton();
    const button = findId(graph, 'Command_TestLight');
    const path = findFocusPath(graph, button);
    const revealed = keepRevealed(graph, new Set(listPathPorts(graph, path)));

    assert.deepStrictEqual(
      [path.map((id) => graph.nodes.find((node) => node.id === id)!.title), revealed.nodes.some((node) => node.id === button)],
      [['TestUnit', 'TestCommandSet', 'Command_TestLight'], true],
    );
    assert.deepStrictEqual(findFocusPath(graph, 'def:weapon:nowhere'), []);
  });

  test('the breadcrumb says the object, the concept, the frame a path enters and the node', async () => {
    const graph = await build();
    const sword = findId(graph, 'TestSword');
    const crumbs = listFocusCrumbs(graph, findFocusPath(graph, sword), findGraphFrames(graph), 'Combat');

    assert.deepStrictEqual(
      crumbs.map((crumb) => crumb.label),
      ['TestUnit', 'Combat', 'Weapons · normal', 'TestSword'],
    );
    assert.deepStrictEqual(
      crumbs.map((crumb) => crumb.node !== undefined),
      [true, false, true, true],
    );
  });

  test('Back keeps each step once in a row, oldest first, and at most the last 50', () => {
    const overview: FocusStep = { level: 'overview' };
    const at = (node: string): FocusStep => ({ level: 'detail', node, revealed: [], concepts: [] });
    let stack = pushFocusStep([], overview);

    stack = pushFocusStep(stack, at('sword'));
    stack = pushFocusStep(stack, at('sword'));
    stack = pushFocusStep(stack, at('bow'));
    assert.deepStrictEqual(stack, [overview, at('sword'), at('bow')]);

    for (let step = 0; step < 60; step++) {
      stack = pushFocusStep(stack, at(`node${step}`));
    }
    assert.deepStrictEqual([stack.length, stack[0], stack[49]], [50, at('node10'), at('node59')]);
  });
});

suite('Graph search', () => {
  test('a search finds nodes by title first, then by a field name or value, ignoring case, each node once', async () => {
    const graph = await buildWithButton();
    const titles = (query: string) => findSearchHits(graph, query).map((hit) => graph.nodes.find((node) => node.id === hit.node)!.title);

    assert.deepStrictEqual(titles('testlight'), ['SpecialAbilityTestLight', 'Command_TestLight', 'SpecialPowerModule', 'TestCommandSet']);
    assert.deepStrictEqual(findSearchHits(graph, 'slash'), [{ node: findId(graph, 'TestSword'), match: 'DamageType = SLASH' }]);
    assert.deepStrictEqual([findSearchHits(graph, '  '), findSearchHits(graph, 'nothing like it')], [[], []]);
  });
});
