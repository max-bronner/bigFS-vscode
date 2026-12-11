import type { MapBlendRecord, MapTextureClass } from '../../formats/map/mapBlendTiles';
import type { BlendRecordIndex, BlendRect, BlendShape } from './blendGenerate';
import { getCornerRamp } from './cellBlend';
import type { HardEdgeReader } from './hardEdges';
import { createTileLayout, getStampedTile } from './tileLayout';

type Writable = { [index: number]: number; readonly length: number };

export interface SoftenSurface {
  width: number;
  height: number;
  tiles: ArrayLike<number>;
  blends: Writable;
  extraBlends: Writable;
  classes: readonly MapTextureClass[];
  records: readonly MapBlendRecord[];
}

export interface LayerOrder {
  isOver(type: number, other: number): boolean;
}

export const createLayerOrder = (reader: HardEdgeReader, surface: Pick<SoftenSurface, 'width' | 'height' | 'blends' | 'extraBlends'>): LayerOrder => {
  const cellCounts = new Map<number, number>();
  const fades = new Map<string, number>();
  const cellCount = surface.width * surface.height;

  for (let at = 0; at < cellCount; at++) {
    const type = reader.getType(at);

    if (type < 0) {
      continue;
    }
    cellCounts.set(type, (cellCounts.get(type) ?? 0) + 1);
    for (const index of [surface.blends[at], surface.extraBlends[at]]) {
      const faded = index ? reader.getRecordType(index) : -1;

      if (faded >= 0 && faded !== type) {
        fades.set(`${type},${faded}`, (fades.get(`${type},${faded}`) ?? 0) + 1);
      }
    }
  }
  return {
    isOver(type, other) {
      const over = fades.get(`${other},${type}`) ?? 0;
      const under = fades.get(`${type},${other}`) ?? 0;

      if (over !== under) {
        return over > under;
      }

      const count = cellCounts.get(type) ?? 0;
      const otherCount = cellCounts.get(other) ?? 0;

      return count !== otherCount ? count < otherCount : type > other;
    },
  };
};

export type SoftenMerge = 'auto' | 'outwards' | 'inwards' | 'hard';

export interface RegionSizes {
  getSize(at: number): number;
}

export const createRegionSizes = (reader: HardEdgeReader, width: number, height: number): RegionSizes => {
  let sizes: Int32Array | undefined;

  const read = () => {
    const regions = new Int32Array(width * height).fill(-1);
    const regionSizes: number[] = [];
    const stack: number[] = [];

    for (let start = 0; start < width * height; start++) {
      const type = reader.getType(start);

      if (regions[start] >= 0 || type < 0) {
        continue;
      }

      const region = regionSizes.length;
      let size = 0;

      regions[start] = region;
      stack.push(start);
      while (stack.length) {
        const at = stack.pop()!;
        const x = at % width;

        size++;
        for (const next of [x + 1 < width ? at + 1 : -1, x > 0 ? at - 1 : -1, at + width < width * height ? at + width : -1, at - width]) {
          if (next >= 0 && regions[next] < 0 && reader.getType(next) === type) {
            regions[next] = region;
            stack.push(next);
          }
        }
      }
      regionSizes.push(size);
    }
    return regions.map((region) => (region < 0 ? 0 : regionSizes[region]));
  };

  return {
    getSize(at) {
      sizes ??= read();
      return sizes[at] ?? 0;
    },
  };
};

export interface SoftenOptions {
  merge?: SoftenMerge;
  isInArea?(x: number, y: number): boolean;
  innerType?: number;
  regions?: RegionSizes;
  order?: () => LayerOrder;
}

export interface SoftenResult {
  edges: number[];
  softened: number;
  left: number;
  hardened: number;
  cellCount: number;
  changed?: BlendRect;
}

const getShapeCorners = (shape: BlendShape) =>
  getCornerRamp({ ...shape, tile: 0, customEdgeClass: -1 }).reduce((mask, value, corner) => (value >= 1 ? mask | (1 << corner) : mask), 0);

const SHAPES = new Map<number, BlendShape>();

for (const axis of ['horizontal', 'vertical', 'rightDiagonal', 'leftDiagonal'] as const) {
  for (const inverted of [false, true]) {
    for (const longDiagonal of axis === 'rightDiagonal' || axis === 'leftDiagonal' ? [0, 1] : [0]) {
      const shape: BlendShape = {
        horizontal: axis === 'horizontal',
        vertical: axis === 'vertical',
        rightDiagonal: axis === 'rightDiagonal',
        leftDiagonal: axis === 'leftDiagonal',
        inverted,
        longDiagonal,
      };

      SHAPES.set(getShapeCorners(shape), shape);
    }
  }
}

const splitCorners = (mask: number): number[] => {
  if (mask === 0b1111) {
    return [0b1110, 0b0111];
  }
  return SHAPES.has(mask) ? [mask] : [mask & 0b0011, mask & 0b1100];
};

const CORNER_OFFSETS = [
  [0, 0],
  [1, 0],
  [0, 1],
  [1, 1],
] as const;

export const isHardEdgeAt = (reader: HardEdgeReader, edge: number): boolean => reader.isHardEdge(edge >> 1, edge & 1 ? 'north' : 'east');

export const softenEdges = (surface: SoftenSurface, reader: HardEdgeReader, rect: BlendRect, index: BlendRecordIndex, options: SoftenOptions = {}): SoftenResult => {
  const { width, height } = surface;
  const merge = options.merge ?? 'auto';
  const isInArea = options.isInArea ?? (() => true);
  const columns = width - 1;
  const rows = height - 1;
  let layout: ReturnType<typeof createTileLayout> | undefined;
  const getLayout = () => (layout ??= createTileLayout(surface.classes));
  const x0 = Math.max(rect.x, 0);
  const y0 = Math.max(rect.y, 0);
  const x1 = Math.min(rect.x + rect.width, columns);
  const y1 = Math.min(rect.y + rect.height, rows);
  const isIn = (x: number, y: number) => x >= x0 && y >= y0 && x < x1 && y < y1 && isInArea(x, y);
  const isDrawn = (x: number, y: number) => x >= 0 && y >= 0 && x < columns && y < rows && reader.getType(y * width + x) >= 0;
  let changed: BlendRect | undefined;
  let cellCount = 0;

  const getCellsAt = (point: number): [number, number][] => {
    const px = point % width;
    const py = Math.floor(point / width);
    const found: [number, number][] = [];

    CORNER_OFFSETS.forEach(([dx, dy], corner) => {
      if (isDrawn(px - dx, py - dy)) {
        found.push([(py - dy) * width + px - dx, corner]);
      }
    });
    return found;
  };
  const getPoint = (cell: number, corner: number) => cell + CORNER_OFFSETS[corner][1] * width + CORNER_OFFSETS[corner][0];
  const chosen = new Map<number, number>();
  const getWanted = (cell: number): number[] => [0, 1, 2, 3].map((corner) => chosen.get(getPoint(cell, corner)) ?? reader.getShownType(cell, corner));
  const getLayerCorners = (cell: number, wanted: readonly number[]): Map<number, number> => {
    const type = reader.getType(cell);
    const byType = new Map<number, number>();

    for (const layer of [surface.blends[cell], surface.extraBlends[cell]]) {
      const faded = layer ? reader.getRecordType(layer) : -1;

      if (faded >= 0 && faded !== type && wanted.includes(faded)) {
        byType.set(faded, 0);
      }
    }
    wanted.forEach((shown, corner) => {
      if (shown !== type) {
        byType.set(shown, (byType.get(shown) ?? 0) | (1 << corner));
      }
    });
    return byType;
  };
  const isFitting = (cell: number, wanted: readonly number[]) => {
    let layers = 0;

    getLayerCorners(cell, wanted).forEach((corners) => (layers += splitCorners(corners).length));
    return layers <= 2;
  };
  const getLayerClass = (cell: number, type: number): number => {
    for (const layer of [surface.blends[cell], surface.extraBlends[cell]]) {
      const record = layer && reader.getRecordType(layer) === type ? surface.records[layer - 1] : undefined;
      const tile = record && getLayout().getCell(record.tile);

      if (tile) {
        return tile.textureClass;
      }
    }

    const x = cell % width;
    const y = Math.floor(cell / width);

    for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1]]) {
      const tile = isDrawn(x + dx, y + dy) && reader.getType(cell + dy * width + dx) === type ? getLayout().getCell(Number(surface.tiles[cell + dy * width + dx])) : undefined;

      if (tile) {
        return tile.textureClass;
      }
    }
    return type;
  };
  const apply = (cell: number, wanted: readonly number[]) => {
    if (wanted.every((shown, corner) => reader.getShownType(cell, corner) === shown)) {
      return;
    }

    const x = cell % width;
    const y = Math.floor(cell / width);
    const current = [surface.blends[cell], surface.extraBlends[cell]];
    const layers: number[] = [];

    getLayerCorners(cell, wanted).forEach((corners, type) => {
      for (const part of splitCorners(corners)) {
        const kept = current.find((layer) => layer && reader.getRecordType(layer) === type && reader.getRecordCorners(layer) === part);
        const textureClass = getLayerClass(cell, type);

        layers.push(kept || index.find({ tile: getStampedTile(surface.classes[textureClass], x, y), ...SHAPES.get(part)!, customEdgeClass: -1 }));
      }
    });
    surface.blends[cell] = layers[0] ?? 0;
    surface.extraBlends[cell] = layers[1] ?? 0;
    cellCount++;
    changed = joinRect(changed, x, y);
  };

  const points: number[] = [];
  const pointColumns = x1 - x0 + 1;
  const isPointSeen = new Uint8Array(Math.max(0, pointColumns * (y1 - y0 + 1)));

  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (!isIn(x, y) || !isDrawn(x, y)) {
        continue;
      }
      for (const [dx, dy] of CORNER_OFFSETS) {
        const seen = (y + dy - y0) * pointColumns + x + dx - x0;

        if (!isPointSeen[seen]) {
          isPointSeen[seen] = 1;
          points.push((y + dy) * width + x + dx);
        }
      }
    }
  }
  points.sort((a, b) => a - b);

  const isHardPoint = (point: number) => {
    const px = point % width;
    const py = Math.floor(point / width);
    let first = -1;

    for (let corner = 0; corner < 4; corner++) {
      const x = px - CORNER_OFFSETS[corner][0];
      const y = py - CORNER_OFFSETS[corner][1];

      if (isDrawn(x, y)) {
        const shown = reader.getShownType(y * width + x, corner);

        if (first >= 0 && shown !== first) {
          return true;
        }
        first = shown;
      }
    }
    return false;
  };
  const hardPoints = points.filter(isHardPoint);
  const getEdgesAt = (from: readonly number[]): number[] => {
    const found = new Set<number>();

    for (const point of from) {
      const px = point % width;
      const py = Math.floor(point / width);

      for (const [x, y, side] of [
        [px - 1, py, 0],
        [px - 1, py - 1, 0],
        [px, py - 1, 1],
        [px - 1, py - 1, 1],
      ]) {
        const [x2, y2] = side ? [x, y + 1] : [x + 1, y];

        if (x >= 0 && y >= 0 && x2 < columns && y2 < rows && (isIn(x, y) || isIn(x2, y2))) {
          found.add((y * width + x) * 2 + side);
        }
      }
    }
    return [...found].sort((a, b) => a - b);
  };
  const hard = getEdgesAt(hardPoints).filter((edge) => isHardEdgeAt(reader, edge));

  const isFittingAt = (point: number, type: number) =>
    getCellsAt(point).every(([cell, corner]) => {
      const wanted = getWanted(cell);

      wanted[corner] = type;
      return isFitting(cell, wanted);
    });
  const choose = (point: number, types: readonly number[]) => {
    const type = types.find((candidate) => isFittingAt(point, candidate));

    if (type === undefined) {
      return;
    }
    chosen.set(point, type);
  };

  if (merge === 'hard') {
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const cell = y * width + x;

        if (isIn(x, y) && isDrawn(x, y) && (surface.blends[cell] || surface.extraBlends[cell])) {
          surface.blends[cell] = 0;
          surface.extraBlends[cell] = 0;
          cellCount++;
          changed = joinRect(changed, x, y);
        }
      }
    }
  } else {
    const getTypesAt = (point: number) => [...new Set(getCellsAt(point).map(([cell]) => reader.getType(cell)))];
    const getShownAt = (point: number) => getCellsAt(point).map(([cell, corner]) => reader.getShownType(cell, corner));

    const decideAuto = () => {
      const pending = new Set(hardPoints);
      const order = options.order;
      let layerOrder: LayerOrder | undefined;
      const getSettled = (point: number): number | undefined => {
        if (chosen.has(point)) {
          return chosen.get(point);
        }
        if (pending.has(point)) {
          return undefined;
        }

        const shown = getShownAt(point);

        return shown.length && shown.every((type) => type === shown[0]) ? shown[0] : undefined;
      };
      const getLinesFrom = (point: number): [number, boolean][] => {
        const px = point % width;
        const py = Math.floor(point / width);
        const typeAt = (x: number, y: number) => (isDrawn(x, y) ? reader.getType(y * width + x) : -1);
        const isBorder = (a: number, b: number) => a >= 0 && b >= 0 && a !== b;
        const lines: [number, boolean][] = [];

        if (px < columns) {
          lines.push([point + 1, isBorder(typeAt(px, py - 1), typeAt(px, py))]);
        }
        if (px > 0) {
          lines.push([point - 1, isBorder(typeAt(px - 1, py - 1), typeAt(px - 1, py))]);
        }
        if (py < rows) {
          lines.push([point + width, isBorder(typeAt(px - 1, py), typeAt(px, py))]);
        }
        if (py > 0) {
          lines.push([point - width, isBorder(typeAt(px - 1, py - 1), typeAt(px, py - 1))]);
        }
        return lines;
      };
      const decide = (point: number) => {
        pending.delete(point);

        const shown = getShownAt(point);
        const types = [...new Set([...shown, ...getTypesAt(point)])];
        const following = new Map<number, number>();

        for (const [next, isBorder] of getLinesFrom(point)) {
          const settled = isBorder ? getSettled(next) : undefined;

          if (settled !== undefined) {
            following.set(settled, (following.get(settled) ?? 0) + 1);
          }
        }

        const cells = getCellsAt(point);
        const bases = getTypesAt(point);
        const scores = new Map(
          types.map((type) => {
            layerOrder ??= order?.();
            return [
              type,
              [
                following.get(type) ?? 0,
                cells.filter(([cell], at) => shown[at] === type && reader.getType(cell) !== type).length,
                layerOrder ? bases.filter((other) => other !== type && layerOrder!.isOver(type, other)).length : 0,
                shown.filter((each) => each === type).length,
              ],
            ];
          }),
        );

        types.sort((a, b) => {
          const [scoreA, scoreB] = [scores.get(a)!, scores.get(b)!];

          return scoreB[0] - scoreA[0] || scoreB[1] - scoreA[1] || scoreB[2] - scoreA[2] || scoreB[3] - scoreA[3] || a - b;
        });
        choose(point, types);
      };
      const queue: number[] = [];
      const enqueueAround = (point: number) => {
        for (const [next] of getLinesFrom(point)) {
          if (pending.has(next)) {
            queue.push(next);
          }
        }
      };

      for (const point of hardPoints) {
        if (getLinesFrom(point).some(([next, isBorder]) => isBorder && !pending.has(next) && getSettled(next) !== undefined)) {
          queue.push(point);
        }
      }
      for (const start of hardPoints) {
        if (!pending.has(start)) {
          continue;
        }
        if (!queue.length) {
          queue.push(start);
        }
        while (queue.length) {
          const point = queue.shift()!;

          if (pending.has(point)) {
            decide(point);
            enqueueAround(point);
          }
        }
      }
    };

    if (merge === 'auto') {
      decideAuto();
    } else {
      const regions = options.regions ?? createRegionSizes(reader, width, height);
      const getRegionSize = (point: number, type: number) =>
        Math.max(0, ...getCellsAt(point).map(([cell]) => (reader.getType(cell) === type ? regions.getSize(cell) : 0)));

      for (const point of points) {
        const types = getTypesAt(point);

        if (types.length < 2 && !isHardPoint(point)) {
          continue;
        }

        const isInner = (type: number) => type === options.innerType;
        const ranked = [...types].sort((a, b) => {
          const byInner = Number(isInner(b)) - Number(isInner(a));
          const bySize = getRegionSize(point, a) - getRegionSize(point, b);

          return (merge === 'outwards' ? byInner || bySize : -byInner || -bySize) || a - b;
        });

        choose(point, [...ranked, ...getShownAt(point).filter((type) => !ranked.includes(type))]);
      }
    }

    const cells = new Set<number>();

    chosen.forEach((_, point) => getCellsAt(point).forEach(([cell]) => cells.add(cell)));
    [...cells].sort((a, b) => a - b).forEach((cell) => apply(cell, getWanted(cell)));
  }

  const left = hard.filter((edge) => isHardEdgeAt(reader, edge)).length;
  const isHardBefore = new Set(hard);
  const hardened = merge === 'hard' ? getEdgesAt(points).filter((edge) => !isHardBefore.has(edge) && isHardEdgeAt(reader, edge)).length : 0;

  return { edges: hard, softened: hard.length - left, left, hardened, cellCount, ...(changed && { changed }) };
};

const joinRect = (rect: BlendRect | undefined, x: number, y: number): BlendRect => {
  if (!rect) {
    return { x, y, width: 1, height: 1 };
  }

  const left = Math.min(rect.x, x);
  const bottom = Math.min(rect.y, y);

  return { x: left, y: bottom, width: Math.max(rect.x + rect.width, x + 1) - left, height: Math.max(rect.y + rect.height, y + 1) - bottom };
};
