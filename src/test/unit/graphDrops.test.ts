import * as assert from 'assert';
import type { GraphNode, GraphPort, ObjectGraph } from '../../game/objects/objectGraph';
import { describeWireRefusal } from '../../webview/objectGraph/wireDrop';
import { describeModuleDropRefusal } from '../../webview/objectGraph/moduleDrop';

const place = (isReadOnly = false) => ({ uri: 'file:///mod/a.ini', line: 0, kind: 'looseFile' as const, path: 'a.ini', isReadOnly });

const node = (overrides: Partial<GraphNode>): GraphNode => ({
  id: 'node',
  kind: 'definition',
  keyword: 'Weapon',
  title: 'Node',
  rows: [],
  slots: [],
  sections: [],
  summaries: [],
  nestedCount: 0,
  includeCount: 0,
  addableBlocks: [],
  isClosed: true,
  depth: 1,
  ...overrides,
});

const port = (overrides: Partial<GraphPort> = {}): GraphPort => ({
  id: 'port',
  name: 'GondorSword',
  namespaces: ['Weapon'],
  line: 3,
  start: 0,
  end: 11,
  targetKey: 'weapon:gondorsword',
  ...overrides,
});

suite('Graph drops', () => {
  test('a wire may be dropped on a definition of its namespace, and says why not on anything else', () => {
    assert.deepStrictEqual(
      [
        describeWireRefusal(port(), node({ namespace: 'Weapon', title: 'GondorBow' })),
        describeWireRefusal(port(), node({ namespace: 'Armor', title: 'GondorArmor' })),
        describeWireRefusal(port({ namespaces: ['Armor'] }), node({ namespace: 'Weapon' })),
        describeWireRefusal(port({ namespaces: ['AudioEvent', 'Multisound'] }), node({ namespace: 'Upgrade' })),
        describeWireRefusal(port(), node({ kind: 'module', title: 'ActiveBody' })),
        describeWireRefusal(port(), node({ kind: 'missing', namespace: 'Weapon', title: 'Gone' })),
      ],
      [
        undefined,
        'A Weapon field cannot name an Armor',
        'An Armor field cannot name a Weapon',
        'An AudioEvent or Multisound field cannot name an Upgrade',
        'ActiveBody is a block of the object, which no field names',
        'Gone is defined nowhere the game reads, so nothing can name it',
      ],
    );
  });

  test("a locked port says its own reason over every node, even one it could name", () => {
    assert.strictEqual(
      describeWireRefusal(port({ locked: 'GondorSword is written in a game file' }), node({ namespace: 'Weapon' })),
      'GondorSword is written in a game file',
    );
  });

  test('a module goes into another object in a file bigFS writes, never the one it is in or a definition of another kind', () => {
    const object = node({ id: 'object', kind: 'object', namespace: 'Object', title: 'GondorFighter', place: place(), slots: [{ id: 'object/slot:behavior', keyword: 'Behavior', count: 1 }] });
    const graph: Pick<ObjectGraph, 'nodes' | 'wires'> = {
      nodes: [object],
      wires: [{ id: 'object/slot:behavior>module', from: 'object/slot:behavior', to: 'module', kind: 'module' }],
    };
    const module = node({ id: 'module', kind: 'module', title: 'FireWeaponUpdate' });

    assert.deepStrictEqual(
      [
        describeModuleDropRefusal(graph, module, node({ id: 'other', namespace: 'Object', title: 'GondorArcher', place: place() })),
        describeModuleDropRefusal(graph, module, object),
        describeModuleDropRefusal(graph, module, node({ id: 'other', namespace: 'Object', title: 'GondorArcher', place: place(true) })),
        describeModuleDropRefusal(graph, module, node({ id: 'sword', namespace: 'Weapon', title: 'GondorSword', place: place() })),
      ],
      [
        undefined,
        'FireWeaponUpdate is written in GondorFighter already',
        'GondorArcher is in a file bigFS does not write: edit it in your mod first',
        'A module goes into an object; GondorSword is not one',
      ],
    );
  });
});
