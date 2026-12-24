export const findRegionWay = (
  regions: readonly { neighbours: readonly number[] }[],
  from: number,
  isTarget: (region: number) => boolean,
  stepCost: (current: number, next: number) => number,
): number[] | undefined => {
  const cost = new Float64Array(regions.length).fill(Infinity);
  const previous = new Int32Array(regions.length).fill(-1);
  const settled = new Uint8Array(regions.length);
  const heap = createRegionHeap();

  cost[from] = 0;
  heap.push(from, 0);
  while (heap.size) {
    const [current, reached] = heap.pop();

    if (settled[current] || reached !== cost[current]) {
      continue;
    }
    if (isTarget(current)) {
      const way: number[] = [];

      for (let at = current; at >= 0; at = previous[at]) {
        way.push(at);
      }
      return way.reverse();
    }
    settled[current] = 1;
    for (const next of regions[current].neighbours) {
      const total = cost[current] + stepCost(current, next);

      if (total < cost[next]) {
        cost[next] = total;
        previous[next] = current;
        heap.push(next, total);
      }
    }
  }
  return undefined;
};

export const getCentreDistance = (regions: readonly { centre: readonly [number, number] }[], a: number, b: number): number =>
  Math.hypot(regions[b].centre[0] - regions[a].centre[0], regions[b].centre[1] - regions[a].centre[1]);

const createRegionHeap = () => {
  const regions: number[] = [];
  const costs: number[] = [];
  const isBefore = (a: number, b: number) => costs[a] < costs[b] || (costs[a] === costs[b] && regions[a] < regions[b]);
  const swap = (a: number, b: number) => {
    [regions[a], regions[b]] = [regions[b], regions[a]];
    [costs[a], costs[b]] = [costs[b], costs[a]];
  };

  return {
    get size() {
      return regions.length;
    },
    push(region: number, cost: number) {
      regions.push(region);
      costs.push(cost);
      for (let at = regions.length - 1; at > 0; ) {
        const parent = (at - 1) >> 1;

        if (!isBefore(at, parent)) {
          break;
        }
        swap(at, parent);
        at = parent;
      }
    },
    pop(): [number, number] {
      const top: [number, number] = [regions[0], costs[0]];
      const lastRegion = regions.pop()!;
      const lastCost = costs.pop()!;

      if (regions.length) {
        regions[0] = lastRegion;
        costs[0] = lastCost;
        for (let at = 0; ; ) {
          const left = at * 2 + 1;
          let first = at;

          if (left < regions.length && isBefore(left, first)) {
            first = left;
          }
          if (left + 1 < regions.length && isBefore(left + 1, first)) {
            first = left + 1;
          }
          if (first === at) {
            break;
          }
          swap(at, first);
          at = first;
        }
      }
      return top;
    },
  };
};
