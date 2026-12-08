import * as assert from 'assert';
import type { GraphNode, GraphPort, GraphRow, GraphSection, ObjectGraph } from '../../game/objects/objectGraph';
import { listContextMenuEntries } from '../../webview/objectGraph/contextMenuEntries';
import type { ContextMenuEntry } from '../../webview/objectGraph/contextMenuEntries';

const place = (isReadOnly: boolean) => ({ uri: 'file:///x.ini', line: 0, kind: 'looseFile' as const, path: isReadOnly ? 'weapon.ini' : 'mod.ini', isReadOnly });

const makeNode = (node: Partial<GraphNode>): GraphNode =>
  ({ rows: [], sections: [], slots: [], summaries: [], addableBlocks: [], isClosed: true, depth: 1, ...node }) as GraphNode;

const parentPort = { id: 'parent', name: 'TestParent', namespaces: ['Object'], target: 'def:object:testparent' } as GraphPort;
const swordPort = { id: 'sword', name: 'TestSword', namespaces: ['Weapon'], target: 'def:weapon:testsword' } as GraphPort;
const child = makeNode({
  id: 'object',
  kind: 'object',
  keyword: 'ChildObject',
  namespace: 'Object',
  title: 'TestChild',
  place: place(false),
  depth: 0,
  rows: [
    { keyword: 'ChildObject', ports: [parentPort], isHeader: true } as unknown as GraphRow,
    { keyword: 'Weapon', ports: [swordPort] } as unknown as GraphRow,
  ],
});
const moduleSection = { id: 'parent/ai', keyword: 'Behavior', name: 'AIUpdateInterface ModuleTag_AI', line: 4, rows: [], sections: [] } as unknown as GraphSection;
const parent = makeNode({ id: 'def:object:testparent', kind: 'definition', keyword: 'Object', namespace: 'Object', title: 'TestParent', place: place(true), sections: [moduleSection] });
const sword = makeNode({ id: 'def:weapon:testsword', kind: 'definition', keyword: 'Weapon', namespace: 'Weapon', title: 'TestSword', place: place(false) });
const graph = { name: 'TestChild', keyword: 'ChildObject', nodes: [child, parent, sword], wires: [], addableFields: {} } as unknown as ObjectGraph;

const findEntry = (entries: (ContextMenuEntry | 'separator')[], action: string) =>
  entries.find((each): each is ContextMenuEntry => each !== 'separator' && each.action === action);

const isEnabled = (entries: (ContextMenuEntry | 'separator')[], action: string) => {
  const entry = findEntry(entries, action);

  return entry ? entry.disabled === undefined : undefined;
};

suite('contextMenuEntries', () => {
  test('offers Paste and Add on the empty plane', () => {
    assert.deepStrictEqual(
      listContextMenuEntries(graph, {}, () => false).map((each) => each !== 'separator' && each.action),
      ['paste', 'add'],
    );
  });

  test('lets a writable definition be copied, renamed and deleted, and says why it has no own version', () => {
    const entries = listContextMenuEntries(graph, { node: sword }, () => false);

    assert.deepStrictEqual(
      ['copy', 'paste', 'duplicate', 'rename', 'delete', 'own', 'replace', 'makeCopy'].map((action) => isEnabled(entries, action)),
      [true, true, true, true, true, false, true, true],
    );
    assert.match(findEntry(entries, 'own')!.disabled!, /writes already/);
  });

  test('leaves a read-only definition to be duplicated into the mod or owned, and says it is read-only elsewhere', () => {
    const entries = listContextMenuEntries(graph, { node: parent }, () => true);

    assert.deepStrictEqual(
      ['copy', 'duplicate', 'rename', 'delete', 'own'].map((action) => isEnabled(entries, action)),
      [true, true, false, false, true],
    );
    assert.match(findEntry(entries, 'delete')!.disabled!, /read-only/);
    assert.strictEqual(findEntry(entries, 'toggle')!.label, 'Unfold');
    assert.deepStrictEqual(
      [false, true].map((isExtended) => findEntry(listContextMenuEntries(graph, { node: parent }, () => false, () => isExtended), 'values')!.label),
      ['Show values', 'Hide values'],
    );
  });

  test("offers to replace or remove a module of the ChildObject's parent in the ChildObject, on the module's section only", () => {
    const onSection = listContextMenuEntries(graph, { node: parent, section: moduleSection }, () => false);
    const onNode = listContextMenuEntries(graph, { node: parent }, () => false);

    assert.deepStrictEqual(
      [isEnabled(onSection, 'replaceInChild'), isEnabled(onSection, 'removeFromChild'), findEntry(onNode, 'replaceInChild')],
      [true, true, undefined],
    );
  });

  test("never deletes the graph's own object, and removes only a pinned node from the graph", () => {
    const entries = listContextMenuEntries(graph, { node: child }, () => false);
    const pinned = listContextMenuEntries(graph, { node: { ...sword, isPinned: true } as GraphNode }, () => false);

    assert.deepStrictEqual([isEnabled(entries, 'delete'), isEnabled(entries, 'unpin'), isEnabled(pinned, 'unpin')], [false, false, true]);
  });
});
