import type { GraphNode, GraphRow, GraphSection, ObjectGraph } from '../../game/objects/objectGraph';
import { listNodeRows } from '../../game/objects/objectGraph';
import { getNamespaceFamily } from './namespaceStyle';

const isSoundNamespace = (namespace: string) => getNamespaceFamily(namespace).name === 'Sounds';

const isSoundRow = (row: GraphRow) => row.ports.length > 0 && row.ports.every((port) => port.namespaces.every(isSoundNamespace));

const withoutSoundRows = (section: GraphSection): GraphSection => ({
  ...section,
  rows: section.rows.filter((row) => !isSoundRow(row)),
  sections: section.sections.map(withoutSoundRows),
});

export const hideSounds = (graph: ObjectGraph): ObjectGraph => {
  const isSoundNode = (node: GraphNode) =>
    (node.kind === 'definition' || node.kind === 'missing') && isSoundNamespace(node.namespace ?? node.keyword);
  const nodes = graph.nodes
    .filter((node) => !isSoundNode(node))
    .map((node) => ({
      ...node,
      rows: node.rows.filter((row) => !isSoundRow(row)),
      sections: node.sections.map(withoutSoundRows),
    }));
  const ports = new Set(
    nodes.flatMap((node) => [...listNodeRows(node).flatMap((row) => row.ports.map((port) => port.id)), ...node.slots.map((slot) => slot.id)]),
  );
  const ids = new Set(nodes.map((node) => node.id));

  return { ...graph, nodes, wires: graph.wires.filter((wire) => ports.has(wire.from) && ids.has(wire.to)) };
};
