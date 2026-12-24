import type { MapScriptCall, MapScriptNode } from '../../formats/map/mapFile';

export type ScriptLinePart = 'condition' | 'action' | 'else';

export interface ScriptLine {
  part: ScriptLinePart;
  group: number;
  index: number;
}

export interface VisitedScript {
  node: MapScriptNode;
  path: number[];
  groups: Extract<MapScriptNode, { kind: 'group' }>[];
}

export const toPathKey = (path: readonly number[]): string => path.join('/');

export const walkScripts = (lists: readonly (readonly MapScriptNode[])[], visit: (visited: VisitedScript) => void): void => {
  const walk = (nodes: readonly MapScriptNode[], path: number[], groups: VisitedScript['groups']) => {
    nodes.forEach((node, at) => {
      const own = [...path, at];

      visit({ node, path: own, groups });
      if (node.kind === 'group') {
        walk(node.children, own, [...groups, node]);
      }
    });
  };

  lists.forEach((list, slot) => walk(list, [slot], []));
};

export const findScriptNode = (lists: readonly (readonly MapScriptNode[])[], path: readonly number[]): MapScriptNode | undefined => {
  let nodes = lists[path[0]];
  let node: MapScriptNode | undefined;

  for (const at of path.slice(1)) {
    node = nodes?.[at];
    nodes = node?.kind === 'group' ? node.children : [];
  }
  return node;
};

export const listScriptLines = (node: MapScriptNode): { line: ScriptLine; call: MapScriptCall }[] =>
  node.kind === 'group'
    ? []
    : [
        ...node.conditions.flatMap((and, group) => and.map((call, index) => ({ line: { part: 'condition' as const, group, index }, call }))),
        ...node.actions.map((call, index) => ({ line: { part: 'action' as const, group: 0, index }, call })),
        ...node.actionsFalse.map((call, index) => ({ line: { part: 'else' as const, group: 0, index }, call })),
      ];
