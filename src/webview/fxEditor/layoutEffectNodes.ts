import type { Point } from '../shared/plane/plane';
import type { EffectNodes } from './buildEffectNodes';

export interface NodeSize {
  width: number;
  height: number;
}

const COLUMN_GAP = 90;

const ROW_GAP = 24;

const FALLBACK_SIZE: NodeSize = { width: 220, height: 80 };

export const layoutEffectNodes = ({ root, nodes, wires }: EffectNodes, sizes: ReadonlyMap<string, NodeSize> = new Map()): Map<string, Point> => {
  const columns = new Map<string, number>([[root, 0]]);
  const reached = [root];
  const parents = new Map<string, string>();

  for (let at = 0; at < reached.length; at++) {
    for (const wire of wires) {
      if (wire.from === reached[at] && !columns.has(wire.to)) {
        columns.set(wire.to, columns.get(reached[at])! + 1);
        parents.set(wire.to, reached[at]);
        reached.push(wire.to);
      }
    }
  }

  const last = Math.max(0, ...columns.values()) + 1;

  for (const node of nodes) {
    if (!columns.has(node.id)) {
      columns.set(node.id, last);
      reached.push(node.id);
    }
  }

  const sizeOf = (id: string) => sizes.get(id) ?? FALLBACK_SIZE;
  const widths: number[] = [];

  for (const id of reached) {
    const column = columns.get(id)!;

    widths[column] = Math.max(widths[column] ?? 0, sizeOf(id).width);
  }

  const lefts: number[] = [];

  for (let column = 0, x = 0; column < widths.length; column++) {
    lefts[column] = x;
    x += (widths[column] ?? 0) + (widths[column] === undefined ? 0 : COLUMN_GAP);
  }

  const tops: number[] = [];
  const positions = new Map<string, Point>();

  for (const id of reached) {
    const column = columns.get(id)!;
    const parent = parents.get(id);
    const y = Math.max(tops[column] ?? 0, parent ? positions.get(parent)!.y : 0);

    positions.set(id, { x: lefts[column], y });
    tops[column] = y + sizeOf(id).height + ROW_GAP;
  }
  return positions;
};
