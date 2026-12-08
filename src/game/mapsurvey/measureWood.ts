export const GROVE_LINK = 80;

export const WOOD_RADII = [400, 700, 1000] as const;

const LARGE_GROVE = 10;

export interface SurveyWood {
  trees: number;
  perStart: number[][];
  fairness: number;
  nearestMedian: number;
  largestGrove: number;
  largeGroves: number;
}

const bucketPoints = (points: readonly (readonly [number, number])[], size: number): Map<string, number[]> => {
  const buckets = new Map<string, number[]>();

  points.forEach(([x, y], at) => {
    const key = `${Math.floor(x / size)},${Math.floor(y / size)}`;
    const bucket = buckets.get(key);

    if (bucket) {
      bucket.push(at);
    } else {
      buckets.set(key, [at]);
    }
  });
  return buckets;
};

const forEachNear = (buckets: Map<string, number[]>, size: number, x: number, y: number, visit: (at: number) => void): void => {
  const bx = Math.floor(x / size);
  const by = Math.floor(y / size);

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      for (const at of buckets.get(`${bx + dx},${by + dy}`) ?? []) {
        visit(at);
      }
    }
  }
};

export const measureWood = (trees: readonly (readonly [number, number])[], starts: readonly (readonly [number, number])[]): SurveyWood => {
  const perStart = starts.map(([sx, sy]) => WOOD_RADII.map((radius) => trees.filter(([x, y]) => (x - sx) ** 2 + (y - sy) ** 2 <= radius * radius).length));
  const within = perStart.map((counts) => counts[WOOD_RADII.length - 1]);
  const fewest = Math.min(...within);
  const fairness = within.length < 2 ? 1 : fewest > 0 ? Math.max(...within) / fewest : Infinity;

  const near = bucketPoints(trees, 100);
  const nearest: number[] = [];

  trees.forEach(([x, y], at) => {
    let best = Infinity;

    forEachNear(near, 100, x, y, (other) => {
      if (other !== at) {
        best = Math.min(best, Math.hypot(trees[other][0] - x, trees[other][1] - y));
      }
    });
    if (Number.isFinite(best)) {
      nearest.push(best);
    }
  });
  nearest.sort((a, b) => a - b);

  const parent = trees.map((_, at) => at);
  const find = (at: number): number => {
    while (parent[at] !== at) {
      parent[at] = parent[parent[at]];
      at = parent[at];
    }
    return at;
  };
  const linked = bucketPoints(trees, GROVE_LINK);

  trees.forEach(([x, y], at) => {
    forEachNear(linked, GROVE_LINK, x, y, (other) => {
      if (other > at && Math.hypot(trees[other][0] - x, trees[other][1] - y) <= GROVE_LINK) {
        parent[find(at)] = find(other);
      }
    });
  });
  const groves = new Map<number, number>();

  trees.forEach((_, at) => groves.set(find(at), (groves.get(find(at)) ?? 0) + 1));
  const sizes = [...groves.values()];

  return {
    trees: trees.length,
    perStart,
    fairness,
    nearestMedian: nearest.length ? Math.round(nearest[Math.floor(nearest.length / 2)]) : 0,
    largestGrove: Math.max(0, ...sizes),
    largeGroves: sizes.filter((size) => size >= LARGE_GROVE).length,
  };
};
