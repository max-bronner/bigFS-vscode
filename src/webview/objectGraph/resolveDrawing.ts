import { applyGraphDelta } from '../../game/objects/graphDelta';
import type { ObjectGraph } from '../../game/objects/objectGraph';
import type { ObjectGraphMessage } from './protocol';

export interface HeldDrawing {
  graph: ObjectGraph;
  revision: number;
  layoutKey: string;
}

export const resolveDrawing = (
  held: HeldDrawing | undefined,
  message: Extract<ObjectGraphMessage, { kind: 'graph' | 'graphDelta' }>,
): ObjectGraph | undefined => {
  if (message.kind === 'graph') {
    return message.graph;
  }
  return held && held.revision === message.base && held.layoutKey === message.layoutKey
    ? applyGraphDelta(held.graph, message.delta)
    : undefined;
};
