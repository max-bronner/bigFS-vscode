import { listNodeRows } from '../../game/objects/objectGraph';
import type { ObjectGraph } from '../../game/objects/objectGraph';

export interface SearchHit {
  node: string;
  match: string;
}

export const findSearchHits = (graph: Pick<ObjectGraph, 'nodes'>, query: string): SearchHit[] => {
  const search = query.trim().toLowerCase();

  if (!search) {
    return [];
  }

  const byTitle: SearchHit[] = [];
  const byRow: SearchHit[] = [];

  for (const node of graph.nodes) {
    if (node.title.toLowerCase().includes(search)) {
      byTitle.push({ node: node.id, match: node.title });
      continue;
    }

    const row = listNodeRows(node).find(
      (each) => each.keyword.toLowerCase().includes(search) || each.value.toLowerCase().includes(search),
    );

    if (row) {
      byRow.push({ node: node.id, match: `${row.keyword} = ${row.value}` });
    }
  }
  return [...byTitle, ...byRow];
};
