import { CELL_SIZE } from '../../../formats/map/mapGround';
import type { LayoutAnchors, WorldPoint } from '../layoutAnchors';
import { createRandom } from '../noise';
import { samplePoissonDisc } from '../poisson';
import { blurField, type PlanGrid } from './planGrid';
import { NATURAL_SHARES, sampleNaturalField } from './naturalFields';

export const REGION_SPACING = 255;

const WARP = 55;

const MERGE_SHARE = 1;

const IMAGE_SHARE = 0.75;

export interface Region {
  seed: WorldPoint;
  centre: WorldPoint;
  samples: number;
  neighbours: number[];
}

export interface RegionGraph {
  regions: Region[];
  labels: Int32Array;
  edges: Map<number, number>;
  images: number[][];
}

export const getEdgeKey = (a: number, b: number): number => (a < b ? a * 65536 + b : b * 65536 + a);

const listImages = (anchors: LayoutAnchors, [x, y]: WorldPoint): WorldPoint[] =>
  anchors.getImages(x, y).filter(([ix, iy], at, all) => all.findIndex(([ox, oy]) => Math.hypot(ox - ix, oy - iy) < 1) === at);

export const planRegions = (grid: PlanGrid, anchors: LayoutAnchors, seed: number, forced: readonly WorldPoint[], spacing = REGION_SPACING): RegionGraph => {
  const [width, height] = anchors.size;
  const random = createRandom(seed, 0x2e6);
  const seeds: WorldPoint[] = [];
  const isFar = (point: WorldPoint, reach: number) => seeds.every(([sx, sy]) => Math.hypot(sx - point[0], sy - point[1]) >= reach);
  const add = (point: WorldPoint, reach: number): boolean => {
    let images = listImages(anchors, point);
    const close = images.filter(([ix, iy]) => Math.hypot(ix - point[0], iy - point[1]) < spacing * MERGE_SHARE);

    if (close.length > 1) {
      const middle: WorldPoint = [close.reduce((sum, [ix]) => sum + ix, 0) / close.length, close.reduce((sum, [, iy]) => sum + iy, 0) / close.length];

      images = listImages(anchors, middle);
    }
    const isInside = ([x, y]: WorldPoint) => x >= 0 && y >= 0 && x <= width && y <= height;

    if (!images.every((image) => isFar(image, reach) && (reach <= 1 || isInside(image)))) {
      return false;
    }
    seeds.push(...images);
    return true;
  };

  for (const point of forced) {
    if (anchors.isCanonical(...point) || anchors.imageKind === 'none') {
      add(point, 1);
    }
  }
  for (const point of listMirrorLine(anchors, spacing, random.next())) {
    add(point, spacing * IMAGE_SHARE);
  }
  const candidates = samplePoissonDisc({ centre: [width / 2, height / 2], radius: Math.hypot(width, height) / 2, spacing }, random);

  for (const point of candidates) {
    if (point[0] >= 0 && point[1] >= 0 && point[0] <= width && point[1] <= height && anchors.isCanonical(...point)) {
      add(point, spacing * IMAGE_SHARE);
    }
  }

  const labels = labelSamples(grid, anchors, seed, seeds);
  const count = seeds.length;
  const sums = Array.from({ length: count }, () => [0, 0, 0]);
  const edges = new Map<number, number>();
  const isInPlay = (column: number, row: number) =>
    column >= grid.border && row >= grid.border && column < grid.width - grid.border && row < grid.height - grid.border;

  for (let row = 0; row < grid.height; row++) {
    for (let column = 0; column < grid.width; column++) {
      if (!isInPlay(column, row)) {
        continue;
      }
      const at = row * grid.width + column;
      const label = labels[at];
      const [x, y] = grid.toWorld(column, row);

      sums[label][0] += x;
      sums[label][1] += y;
      sums[label][2]++;
      for (const next of [column + 1 < grid.width && isInPlay(column + 1, row) ? at + 1 : -1, isInPlay(column, row + 1) ? at + grid.width : -1]) {
        if (next >= 0 && labels[next] !== label) {
          const key = getEdgeKey(label, labels[next]);

          edges.set(key, (edges.get(key) ?? 0) + CELL_SIZE);
        }
      }
    }
  }
  const regions: Region[] = seeds.map((point, at) => ({
    seed: point,
    centre: sums[at][2] ? [sums[at][0] / sums[at][2], sums[at][1] / sums[at][2]] : point,
    samples: sums[at][2],
    neighbours: [],
  }));

  for (const key of edges.keys()) {
    const a = Math.floor(key / 65536);
    const b = key % 65536;

    regions[a].neighbours.push(b);
    regions[b].neighbours.push(a);
  }
  for (const region of regions) {
    region.neighbours.sort((a, b) => a - b);
  }
  const findSeed = ([x, y]: WorldPoint) => {
    let best = 0;

    seeds.forEach(([sx, sy], at) => {
      if (Math.hypot(sx - x, sy - y) < Math.hypot(seeds[best][0] - x, seeds[best][1] - y)) {
        best = at;
      }
    });
    return best;
  };
  const images = seeds.map((point) => anchors.getImages(...point).map(findSeed));

  return { regions, labels, edges, images };
};

const listMirrorLine = (anchors: LayoutAnchors, spacing: number, phase: number): WorldPoint[] => {
  if (!anchors.imageKind.startsWith('mirror')) {
    return [];
  }
  const [width, height] = anchors.size;
  const middleOf = (point: WorldPoint): WorldPoint => {
    const [, image] = anchors.getImages(...point);

    return [(point[0] + image[0]) / 2, (point[1] + image[1]) / 2];
  };
  const a = middleOf([0, height / 3]);
  const b = middleOf([width, (2 * height) / 3]);
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);

  if (length < 1) {
    return [];
  }
  const [dx, dy] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  const reach = Math.hypot(width, height);
  const points: WorldPoint[] = [];

  for (let along = -reach + phase * spacing; along <= reach; along += spacing * 0.95) {
    const point: WorldPoint = [a[0] + dx * along, a[1] + dy * along];

    if (point[0] >= 0 && point[1] >= 0 && point[0] <= width && point[1] <= height) {
      points.push(point);
    }
  }
  return points;
};

const labelSamples = (grid: PlanGrid, anchors: LayoutAnchors, seed: number, seeds: readonly WorldPoint[]): Int32Array => {
  const { width, height } = grid;
  const count = width * height;
  const broad = sampleNaturalField(grid, anchors, { scale: 700, seed: seed ^ 0x3b1, octaves: 2 }, NATURAL_SHARES.regions);
  const fine = sampleNaturalField(grid, anchors, { scale: 220, seed: seed ^ 0x77d, octaves: 2 }, NATURAL_SHARES.regions);
  let shiftX: Float32Array = new Float32Array(count);
  let shiftY: Float32Array = new Float32Array(count);

  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const at = row * width + column;
      const left = column > 0 ? at - 1 : at;
      const right = column < width - 1 ? at + 1 : at;
      const down = row > 0 ? at - width : at;
      const up = row < height - 1 ? at + width : at;
      const gx = (broad[right] - broad[left]) * 3 + (fine[right] - fine[left]);
      const gy = (broad[up] - broad[down]) * 3 + (fine[up] - fine[down]);

      shiftX[at] = gx;
      shiftY[at] = gy;
    }
  }
  shiftX = blurField(shiftX, width, height, 3);
  shiftY = blurField(shiftY, width, height, 3);
  const squares = shiftX.reduce((sum, value, at) => sum + value * value + shiftY[at] * shiftY[at], 0);
  const scale = squares > 0 ? WARP / Math.sqrt(squares / count) : 0;
  const [playX, playY] = anchors.size;
  const bucket = REGION_SPACING;
  const columns = Math.ceil(playX / bucket) + 1;
  const rows = Math.ceil(playY / bucket) + 1;
  const buckets: number[][] = Array.from({ length: columns * rows }, () => []);
  const toBucket = (value: number, size: number) => Math.min(size - 1, Math.max(0, Math.floor(value / bucket)));

  seeds.forEach(([x, y], at) => buckets[toBucket(y, rows) * columns + toBucket(x, columns)].push(at));

  const labels = new Int32Array(count);

  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const at = row * width + column;
      const [wx, wy] = grid.toWorld(column, row);
      const x = Math.min(playX, Math.max(0, wx + shiftX[at] * scale));
      const y = Math.min(playY, Math.max(0, wy + shiftY[at] * scale));
      const bx = toBucket(x, columns);
      const by = toBucket(y, rows);
      let best = -1;
      let bestDistance = Infinity;

      for (let reach = 1; best < 0 || reach <= 2; reach++) {
        for (let dy = -reach; dy <= reach; dy++) {
          for (let dx = -reach; dx <= reach; dx++) {
            const cx = bx + dx;
            const cy = by + dy;

            if (cx < 0 || cy < 0 || cx >= columns || cy >= rows || (Math.max(Math.abs(dx), Math.abs(dy)) < reach && reach > 1)) {
              continue;
            }
            for (const index of buckets[cy * columns + cx]) {
              const distance = (seeds[index][0] - x) ** 2 + (seeds[index][1] - y) ** 2;

              if (distance < bestDistance || (distance === bestDistance && index < best)) {
                best = index;
                bestDistance = distance;
              }
            }
          }
        }
        if (reach > Math.max(columns, rows)) {
          break;
        }
      }
      labels[at] = Math.max(0, best);
    }
  }
  mergeIslands(labels, width, height);
  return labels;
};

const mergeIslands = (labels: Int32Array, width: number, height: number): void => {
  const count = labels.length;
  const piece = new Int32Array(count).fill(-1);
  const queue = new Int32Array(count);
  const pieces: { label: number; size: number; cells: [number, number] }[] = [];

  for (let seed = 0; seed < count; seed++) {
    if (piece[seed] >= 0) {
      continue;
    }
    const id = pieces.length;
    let head = 0;
    let tail = 0;

    piece[seed] = id;
    queue[tail++] = seed;
    while (head < tail) {
      const at = queue[head++];
      const x = at % width;

      for (const next of [x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1, at >= width ? at - width : -1, at + width < count ? at + width : -1]) {
        if (next >= 0 && piece[next] < 0 && labels[next] === labels[seed]) {
          piece[next] = id;
          queue[tail++] = next;
        }
      }
    }
    pieces.push({ label: labels[seed], size: tail, cells: [seed, tail] });
  }
  const largest = new Map<number, number>();

  pieces.forEach((each, id) => {
    const best = largest.get(each.label);

    if (best === undefined || pieces[best].size < each.size) {
      largest.set(each.label, id);
    }
  });
  const votes = new Map<number, Map<number, number>>();

  for (let at = 0; at < count; at++) {
    const id = piece[at];

    if (largest.get(labels[at]) === id) {
      continue;
    }
    const x = at % width;

    for (const next of [x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1, at >= width ? at - width : -1, at + width < count ? at + width : -1]) {
      if (next >= 0 && piece[next] !== id) {
        const tally = votes.get(id) ?? new Map<number, number>();

        tally.set(labels[next], (tally.get(labels[next]) ?? 0) + 1);
        votes.set(id, tally);
      }
    }
  }
  const targets = new Map<number, number>();

  for (const [id, tally] of votes) {
    targets.set(id, [...tally].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0]);
  }
  for (let at = 0; at < count; at++) {
    const target = targets.get(piece[at]);

    if (target !== undefined) {
      labels[at] = target;
    }
  }
  void height;
};
