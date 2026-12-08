import * as assert from 'assert';
import type { GraphNode, GraphPort, GraphRow, GraphSection, ObjectGraph } from '../../game/objects/objectGraph';
import { hideSounds } from '../../webview/objectGraph/hideSounds';

const port = (id: string, namespaces: string[], target: string): GraphPort =>
  ({ id, name: id, namespaces, target, line: 0, start: 0, end: 0, targetKey: id }) as GraphPort;

const row = (keyword: string, ports: GraphPort[]): GraphRow =>
  ({ line: 0, keyword, value: '', input: { kind: 'text' }, ports }) as GraphRow;

const node = (id: string, kind: GraphNode['kind'], namespace: string, rows: GraphRow[] = [], sections: GraphSection[] = []): GraphNode =>
  ({ id, kind, keyword: namespace, namespace, title: id, rows, slots: [], sections, depth: kind === 'object' ? 0 : 1 }) as unknown as GraphNode;

const section = (id: string, rows: GraphRow[], sections: GraphSection[] = []): GraphSection =>
  ({ id, keyword: id, line: 0, rows, sections }) as unknown as GraphSection;

suite('hideSounds', () => {
  test('leaves out sound definitions and the rows naming only sounds, and keeps the rest as sent', () => {
    const graph = {
      name: 'Unit',
      keyword: 'Object',
      nodes: [
        node('object', 'object', 'Object', [
          row('VoiceSelect', [port('voice', ['AudioEvent', 'DialogEvent'], 'def:audioevent:voice')]),
          row('Weapon', [port('sword', ['Weapon'], 'def:weapon:sword')]),
          row('Side', []),
        ]),
        node('def:audioevent:voice', 'definition', 'AudioEvent'),
        node('def:weapon:sword', 'definition', 'Weapon'),
      ],
      wires: [
        { id: 'voice>def:audioevent:voice', from: 'voice', to: 'def:audioevent:voice', kind: 'reference' },
        { id: 'sword>def:weapon:sword', from: 'sword', to: 'def:weapon:sword', kind: 'reference' },
      ],
      cut: { nodes: false, depth: false },
      moduleTypes: {},
    } as ObjectGraph;
    const shown = hideSounds(graph);

    assert.deepStrictEqual(
      [shown.nodes.map((each) => each.id), shown.nodes[0].rows.map((each) => each.keyword), shown.wires.map((wire) => wire.id)],
      [['object', 'def:weapon:sword'], ['Weapon', 'Side'], ['sword>def:weapon:sword']],
    );
  });

  test('keeps the wires leaving the rows of a section, and leaves out its rows naming only sounds', () => {
    const graph = {
      name: 'Unit',
      keyword: 'Object',
      nodes: [
        node('object', 'object', 'Object', [row('Weapon', [port('bow', ['Weapon'], 'def:weapon:bow')])]),
        node('def:weapon:bow', 'definition', 'Weapon', [], [
          section('nugget', [row('WarheadTemplate', [port('warhead', ['Weapon'], 'def:weapon:blast')])], [
            section('inner', [row('Sound', [port('whoosh', ['AudioEvent'], 'def:audioevent:whoosh')]), row('Delay', [])]),
          ]),
        ]),
        node('def:weapon:blast', 'definition', 'Weapon'),
        node('def:audioevent:whoosh', 'definition', 'AudioEvent'),
      ],
      wires: [
        { id: 'bow>def:weapon:bow', from: 'bow', to: 'def:weapon:bow', kind: 'reference' },
        { id: 'warhead>def:weapon:blast', from: 'warhead', to: 'def:weapon:blast', kind: 'reference' },
        { id: 'whoosh>def:audioevent:whoosh', from: 'whoosh', to: 'def:audioevent:whoosh', kind: 'reference' },
      ],
      cut: { nodes: false, depth: false },
      moduleTypes: {},
    } as ObjectGraph;
    const shown = hideSounds(graph);

    assert.deepStrictEqual(
      [shown.wires.map((wire) => wire.id), shown.nodes[1].sections[0].sections[0].rows.map((each) => each.keyword)],
      [['bow>def:weapon:bow', 'warhead>def:weapon:blast'], ['Delay']],
    );
  });
});
