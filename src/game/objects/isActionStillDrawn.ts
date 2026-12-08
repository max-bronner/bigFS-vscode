import type { ObjectBlockAction } from './objectBlockEdits';
import { findGraphPort, listNodeSections } from './objectGraph';
import type { GraphNode, ObjectGraph } from './objectGraph';
import type { ObjectGraphAction } from './objectGraphEdits';

const listNamedLines = (action: ObjectBlockAction): number[] =>
  action.kind === 'addField' || action.kind === 'addNestedBlock'
    ? [action.block]
    : action.kind === 'addModule'
      ? []
      : [action.line];

interface DrawnBlock {
  key: string;
  line: number;
  fields: { line: number; keyword: string }[];
}

const describeLine = (blocks: DrawnBlock[], line: number): string | undefined => {
  for (const block of blocks) {
    if (block.line === line) {
      return `block ${block.key} at ${line}`;
    }

    const field = block.fields.find((each) => each.line === line);

    if (field) {
      return `${field.keyword.toLowerCase()} of ${block.key} at ${block.line} of ${block.fields.length}`;
    }
  }
  return undefined;
};

const isEveryLineAlike = (lines: number[], before: DrawnBlock[], after: DrawnBlock[]) =>
  lines.every((line) => {
    const seen = describeLine(before, line);

    return seen !== undefined && seen === describeLine(after, line);
  });

const toDrawnBlocks = (node: GraphNode): DrawnBlock[] => [
  { key: node.id, line: node.place?.line ?? -1, fields: node.rows.filter((row) => !row.isHeader) },
  ...(node.wrapper ? [{ key: node.id + ':wrapper', line: node.wrapper.line, fields: [] }] : []),
  ...listNodeSections(node).map((section) => ({ key: section.id, line: section.line, fields: section.rows })),
];

export const isGraphActionStillDrawn = (action: ObjectGraphAction, before: ObjectGraph, after: ObjectGraph): boolean => {
  switch (action.kind) {
    case 'object': {
      const ownBlocks = (graph: ObjectGraph) =>
        graph.nodes.filter((node) => node.kind === 'object' || node.kind === 'module').flatMap(toDrawnBlocks);

      return isEveryLineAlike(listNamedLines(action.action), ownBlocks(before), ownBlocks(after));
    }
    case 'field': {
      const node = (graph: ObjectGraph) =>
        graph.nodes.filter((each) => each.id === action.node && each.kind === 'definition').flatMap(toDrawnBlocks);

      return isEveryLineAlike(listNamedLines(action.action), node(before), node(after));
    }
    case 'rewire':
    case 'unwire': {
      const seen = findGraphPort(before, action.port);
      const found = findGraphPort(after, action.port);

      return (
        seen !== undefined &&
        found !== undefined &&
        found.port.line === seen.port.line &&
        found.node.place?.line === seen.node.place?.line
      );
    }
  }
};
