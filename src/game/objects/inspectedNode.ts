import type { SchemaFieldDescription } from './objectBlocks';
import type { OverviewFacts } from './objectFacts';
import type { GraphNode, GraphRow, GraphSection, ObjectGraph } from './objectGraph';
import { listParents, readOverviewValue } from './objectOverview';
import type { OverviewValue } from './objectOverview';

export interface InspectedField {
  row: GraphRow;
  value: OverviewValue;
  description?: string;
}

export interface InspectedSection {
  section: GraphSection;
  fields: InspectedField[];
  sections: InspectedSection[];
}

export interface InspectedNode {
  fields: InspectedField[];
  sections: InspectedSection[];
  inherited: InspectedField[];
}

const toKey = (text: string) => text.toLowerCase();

export const readInspectedNode = (
  node: GraphNode,
  graph: Pick<ObjectGraph, 'nodes'>,
  facts: OverviewFacts,
  describe: (context: string) => readonly SchemaFieldDescription[] | undefined,
): InspectedNode => {
  const toField = (owner: GraphNode, row: GraphRow, context: string | undefined, origin: OverviewValue['origin']): InspectedField => ({
    row,
    value: readOverviewValue(owner, row, facts, origin),
    description:
      (context !== undefined && describe(context)?.find((field) => toKey(field.name) === toKey(row.keyword))?.description) || undefined,
  });
  const toSection = (section: GraphSection): InspectedSection => ({
    section,
    fields: section.rows.map((row) => toField(node, row, section.context, 'own')),
    sections: section.sections.map(toSection),
  });
  const written = new Set(node.rows.filter((row) => !row.isHeader).map((row) => toKey(row.keyword)));
  const inherited: InspectedField[] = [];

  if (node.kind === 'object') {
    for (const parent of listParents(graph, node)) {
      const fields = parent.rows.filter((row) => !row.isHeader && !written.has(toKey(row.keyword)));

      inherited.push(...fields.map((row) => toField(parent, row, parent.context, 'inherited')));
      for (const row of fields) {
        written.add(toKey(row.keyword));
      }
    }
  }
  return {
    fields: node.rows.map((row) => toField(node, row, node.context, 'own')),
    sections: node.sections.map(toSection),
    inherited,
  };
};
