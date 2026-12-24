import * as assert from 'assert';
import type { BuiltObjectGraph } from '../../game/objects/objectGraph';
import { requireWithVscode } from './requireWithVscode';

const vscodeStub = {
  Uri: { parse: (value: string) => ({ toString: () => value }) },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { getNodeDefinition } = requireWithVscode(
  vscodeStub,
  () => require('../../features/objectGraph/graphNodeEdits') as typeof import('../../features/objectGraph/graphNodeEdits'),
);
/* eslint-enable @typescript-eslint/no-require-imports */

const OBJECT = { startLine: 4, lines: ['Object TestUnit', '  Body = ActiveBody ModuleTag_Body', '  End', 'End'] };
const SWORD = { startLine: 0, lines: ['Weapon TestSword', 'End'] };
const place = (line: number) => ({ uri: 'file:///unit.ini', line, kind: 'thisFile', path: 'unit.ini', isReadOnly: false });

const built = {
  graph: {
    nodes: [
      { id: 'object', kind: 'object', namespace: 'Object', title: 'TestUnit', place: place(4) },
      { id: 'module:body', kind: 'module', title: 'ActiveBody', place: place(5) },
      { id: 'def:weapon:testsword', kind: 'definition', namespace: 'Weapon', title: 'TestSword', place: place(0) },
      { id: 'missing:x', kind: 'missing', namespace: 'Weapon', title: 'Gone' },
    ],
  },
  snapshots: { object: OBJECT, 'module:body': OBJECT, 'def:weapon:testsword': SWORD },
} as unknown as BuiltObjectGraph;

suite('The definition a graph node belongs to', () => {
  test("a module's is its object's, a definition's its own, and a missing name has none", () => {
    const [object, module, sword, missing] = built.graph.nodes.map((node) => getNodeDefinition(built, node));

    assert.deepStrictEqual(
      [module && [module.namespace, module.name, module.snapshot], sword && [sword.namespace, sword.name], missing],
      [['Object', 'TestUnit', OBJECT], ['Weapon', 'TestSword'], undefined],
    );
    assert.deepStrictEqual([module?.name, module?.uri.toString(), module?.snapshot], [object?.name, object?.uri.toString(), object?.snapshot]);
  });
});
