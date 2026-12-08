import * as assert from 'assert';
import { buildObjectGraph } from '../../game/objects/objectGraph';
import type { BuiltObjectGraph, GraphNode, GraphPlace, ObjectGraph, ResolvedDefinition } from '../../game/objects/objectGraph';
import { applyGraphDelta, diffGraph } from '../../game/objects/graphDelta';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { loadSageIniSchema } from './loadSageIniSchema';

const schema = loadSageIniSchema();

const UNIT = `Object TestUnit
  Body = ActiveBody ModuleTag_Body
    MaxHealth = 200
  End
  WeaponSet
    Conditions = None
    Weapon = PRIMARY TestSword
  End
  Draw = W3DScriptedModelDraw ModuleTag_Draw
    DefaultModelConditionState
      Model = TestModel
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
End
`;

const read = (text: string) => {
  const lines = text.split('\n');

  return { lines, parsed: parseSageIni(lines, schema) };
};

const place = (path: string, line: number): GraphPlace => ({ uri: `file:///${path}`, line, kind: 'looseFile', path, isReadOnly: false });

const build = async (unit: string, libraryText = LIBRARY): Promise<ObjectGraph> => {
  const library = read(libraryText);
  const resolve = (namespace: string, name: string): Promise<ResolvedDefinition | undefined> => {
    const block = library.parsed.blocks.find(
      (each) => each.keyword.toLowerCase() === namespace.toLowerCase() && each.name?.toLowerCase() === name.toLowerCase(),
    );

    return Promise.resolve(block && { name, keyword: block.keyword, place: place('library.ini', block.startLine), ...library });
  };
  const built = (await buildObjectGraph({
    schema,
    ...read(unit),
    line: 0,
    place: place('unit.ini', 0),
    resolveMacro: () => undefined,
    resolve,
    expanded: new Set(),
  })) as BuiltObjectGraph;

  return JSON.parse(JSON.stringify(built.graph)) as ObjectGraph;
};

const roundTrip = (previous: ObjectGraph, next: ObjectGraph) => {
  const delta = diffGraph(previous, next)!;

  return { delta, rebuilt: applyGraphDelta(previous, JSON.parse(JSON.stringify(delta))) };
};

suite('Graph delta', () => {
  test('rebuilds a graph after a value in a section changed, sending only the node that holds it', async () => {
    const previous = await build(UNIT);
    const next = await build(UNIT, LIBRARY.replace('Damage = 30', 'Damage = 45'));
    const { delta, rebuilt } = roundTrip(previous, next);

    assert.deepStrictEqual(rebuilt, next);
    assert.deepStrictEqual(
      [delta.nodes.changed.map((node) => node.title), delta.nodes.added, delta.nodes.removed, delta.wires, delta.inputValues],
      [['TestSword'], [], [], { removed: [], changed: [], added: [] }, undefined],
    );
  });

  test('keeps every unchanged node the same object, so the page reuses its view', async () => {
    const previous = await build(UNIT);
    const next = await build(UNIT.replace('MaxHealth = 200', 'MaxHealth = 250'));
    const { rebuilt } = roundTrip(previous, next);
    const find = (graph: ObjectGraph, title: string) => graph.nodes.find((node) => node.title === title);

    assert.deepStrictEqual(rebuilt, next);
    assert.strictEqual(find(rebuilt, 'TestSword'), find(previous, 'TestSword'));
    assert.notStrictEqual(find(rebuilt, 'ActiveBody'), find(previous, 'ActiveBody'));
  });

  test('rebuilds a graph whose nodes and wires were added, removed and reordered', async () => {
    const previous = await build(UNIT);
    const rewired = await build(UNIT.replace('PRIMARY TestSword', 'PRIMARY TestBow'));
    const moved = UNIT.replace(
      /( {2}Body = [\s\S]*?\n {2}End\n)( {2}WeaponSet[\s\S]*?\n {2}End\n)/,
      (_whole, body: string, weaponSet: string) => weaponSet + body,
    );
    const reordered = await build(moved);
    const shrunk = await build(UNIT.replace(/ {2}WeaponSet[\s\S]*?\n {2}End\n/, ''));

    for (const next of [rewired, reordered, shrunk]) {
      assert.deepStrictEqual(roundTrip(previous, next).rebuilt, next);
      assert.deepStrictEqual(roundTrip(next, previous).rebuilt, previous);
    }
    assert.ok(roundTrip(previous, rewired).delta.nodes.removed.length > 0);
    assert.ok(roundTrip(previous, rewired).delta.wires.added.length > 0);
  });

  test('gives the order only when the nodes left in place would not have it', () => {
    const node = (id: string) => ({ id, rows: [] }) as unknown as GraphNode;
    const graph = (ids: string[]): ObjectGraph => ({
      name: 'TestUnit',
      keyword: 'Object',
      nodes: ids.map(node),
      wires: [],
      cut: { nodes: false, depth: false },
      moduleTypes: {},
      inputValues: {},
      addableFields: {},
    });

    assert.strictEqual(diffGraph(graph(['a', 'b']), graph(['a', 'b', 'c']))!.nodes.order, undefined);
    assert.deepStrictEqual(diffGraph(graph(['a', 'b']), graph(['c', 'b', 'a']))!.nodes.order, ['c', 'b', 'a']);
    assert.deepStrictEqual(applyGraphDelta(graph(['a', 'b']), diffGraph(graph(['a', 'b']), graph(['c', 'b', 'a']))!).nodes.map((each) => each.id), ['c', 'b', 'a']);
    assert.strictEqual(diffGraph(graph(['a', 'a']), graph(['a'])), undefined);
  });

  test('sends the tables a graph sends once only when they changed', async () => {
    const previous = await build(UNIT);
    const next = { ...previous, inputValues: { ...previous.inputValues, testfield: ['A', 'B'] } };
    const { delta, rebuilt } = roundTrip(previous, next);

    assert.deepStrictEqual([delta.inputValues, delta.moduleTypes, delta.addableFields, rebuilt], [next.inputValues, undefined, undefined, next]);
  });
});
