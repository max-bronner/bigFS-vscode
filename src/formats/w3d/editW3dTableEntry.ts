import type { W3dChunkNode } from './w3dChunkTree';

const editNthChild = (node: W3dChunkNode, id: number, index: number, edit: (child: W3dChunkNode) => W3dChunkNode | undefined): W3dChunkNode | undefined => {
  if (!node.isContainer) {
    return undefined;
  }
  const child = node.children.filter((each) => each.id === id)[index];
  const edited = child && edit(child);

  return edited && { ...node, children: node.children.map((each) => (each === child ? edited : each)) };
};

export const editW3dTableEntry = (
  mesh: W3dChunkNode,
  tableId: number,
  entryId: number,
  index: number,
  edit: (entry: W3dChunkNode) => W3dChunkNode | undefined,
): W3dChunkNode | undefined => editNthChild(mesh, tableId, 0, (table) => editNthChild(table, entryId, index, edit));
