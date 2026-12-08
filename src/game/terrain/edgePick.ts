export interface PickEdge {
  id: number;
  points: readonly (readonly [number, number] | undefined)[];
}

export const getSegmentDistance = (
  [px, py]: readonly [number, number],
  [ax, ay]: readonly [number, number],
  [bx, by]: readonly [number, number],
): number => {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length)) : 0;

  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};

export const getEdgeDistance = (point: readonly [number, number], points: PickEdge['points']): number => {
  let best = Infinity;

  for (let at = 1; at < points.length; at++) {
    const a = points[at - 1];
    const b = points[at];

    if (a && b) {
      best = Math.min(best, getSegmentDistance(point, a, b));
    }
  }
  return best;
};

export const pickEdges = (point: readonly [number, number], edges: Iterable<PickEdge>, radius: number): number[] => {
  const hits: { id: number; distance: number }[] = [];

  for (const edge of edges) {
    const distance = getEdgeDistance(point, edge.points);

    if (distance <= radius) {
      hits.push({ id: edge.id, distance });
    }
  }
  return hits.sort((a, b) => a.distance - b.distance).map((hit) => hit.id);
};
