import type { MapBlendRecord, MapTextureClass } from '../../formats/map/mapBlendTiles';
import { getStampedTile } from './tileLayout';
import { l10n } from '../../core/l10n';

export const NEIGHBOURS = [
  { dx: 1, dy: 0 },
  { dx: 0, dy: 1 },
  { dx: -1, dy: 0 },
  { dx: 0, dy: -1 },
  { dx: 1, dy: 1 },
  { dx: -1, dy: 1 },
  { dx: -1, dy: -1 },
  { dx: 1, dy: -1 },
] as const;

const EAST = 1;
const NORTH = 2;
const WEST = 4;
const SOUTH = 8;
const NORTH_EAST = 16;
const NORTH_WEST = 32;
const SOUTH_WEST = 64;
const SOUTH_EAST = 128;

export type BlendShape = Pick<MapBlendRecord, 'horizontal' | 'vertical' | 'rightDiagonal' | 'leftDiagonal' | 'inverted' | 'longDiagonal'>;

const shape = (axis: 'horizontal' | 'vertical' | 'rightDiagonal' | 'leftDiagonal', inverted: boolean, isLong = false): BlendShape => ({
  horizontal: axis === 'horizontal',
  vertical: axis === 'vertical',
  rightDiagonal: axis === 'rightDiagonal',
  leftDiagonal: axis === 'leftDiagonal',
  inverted,
  longDiagonal: isLong ? 1 : 0,
});

export const getBlendShape = (mask: number): BlendShape | undefined => {
  const [east, north, west, south] = [mask & EAST, mask & NORTH, mask & WEST, mask & SOUTH];

  if ((east && west) || (north && south)) {
    return undefined;
  }
  if ((east || west) && (north || south)) {
    return shape(east ? 'rightDiagonal' : 'leftDiagonal', !!south, true);
  }
  if (east || west) {
    return shape('horizontal', !!west);
  }
  if (north || south) {
    return shape('vertical', !!south);
  }
  if (mask & SOUTH_WEST) {
    return shape('leftDiagonal', true);
  }
  if (mask & NORTH_WEST) {
    return shape('leftDiagonal', false);
  }
  if (mask & SOUTH_EAST) {
    return shape('rightDiagonal', true);
  }
  return mask & NORTH_EAST ? shape('rightDiagonal', false) : undefined;
};

const EAST_SIDE = EAST | NORTH_EAST | SOUTH_EAST;
const WEST_SIDE = WEST | NORTH_WEST | SOUTH_WEST;
const NORTH_SIDE = NORTH | NORTH_EAST | NORTH_WEST;
const SOUTH_SIDE = SOUTH | SOUTH_EAST | SOUTH_WEST;

export const getBlendShapes = (mask: number): BlendShape[] => {
  const single = getBlendShape(mask);

  if (single || !mask) {
    return single ? [single] : [];
  }

  if ((mask & EAST) && (mask & WEST) && (mask & NORTH) && (mask & SOUTH)) {
    return [getBlendShape(EAST | NORTH)!, getBlendShape(WEST | SOUTH)!];
  }

  const [one, other] = (mask & EAST) && (mask & WEST) ? [mask & ~WEST_SIDE, mask & ~EAST_SIDE] : [mask & ~SOUTH_SIDE, mask & ~NORTH_SIDE];

  return [getBlendShape(one), getBlendShape(other)].filter((shape): shape is BlendShape => !!shape);
};

export const getNeighbourMask = (width: number, height: number, x: number, y: number, test: (index: number) => boolean): number => {
  let mask = 0;

  NEIGHBOURS.forEach(({ dx, dy }, bit) => {
    const nx = x + dx;
    const ny = y + dy;

    if (nx >= 0 && ny >= 0 && nx < width && ny < height && test(ny * width + nx)) {
      mask |= 1 << bit;
    }
  });
  return mask;
};

export const getBlendRecordLimit = (version: number): number => (version < 14 ? 0xffff : 0xffffffff);

export interface BlendRecordIndex {
  find(record: MapBlendRecord): number;
  readonly added: readonly MapBlendRecord[];
}

const toKey = (record: MapBlendRecord) =>
  [
    record.tile,
    +record.horizontal,
    +record.vertical,
    +record.rightDiagonal,
    +record.leftDiagonal,
    +record.inverted,
    record.longDiagonal,
    record.customEdgeClass,
  ].join(',');

export interface BlendRecordKeys {
  read: MapBlendRecord[];
  indexes: Map<string, number>;
}

export const createBlendRecordKeys = (): BlendRecordKeys => ({ read: [], indexes: new Map() });

const syncKeys = (keys: BlendRecordKeys, records: readonly MapBlendRecord[]) => {
  let kept = 0;

  while (kept < keys.read.length && kept < records.length && keys.read[kept] === records[kept]) {
    kept++;
  }
  for (let at = kept; at < keys.read.length; at++) {
    const key = toKey(keys.read[at]);

    if (keys.indexes.get(key) === at + 1) {
      keys.indexes.delete(key);
    }
  }
  keys.read.length = kept;
  for (let at = kept; at < records.length; at++) {
    const key = toKey(records[at]);

    if (!keys.indexes.has(key)) {
      keys.indexes.set(key, at + 1);
    }
    keys.read.push(records[at]);
  }
};

export const createBlendRecordIndex = (
  records: MapBlendRecord[],
  limit = Number.MAX_SAFE_INTEGER,
  keys = createBlendRecordKeys(),
): BlendRecordIndex => {
  const added: MapBlendRecord[] = [];
  let isSynced = false;

  return {
    find(record) {
      if (!isSynced) {
        syncKeys(keys, records);
        isSynced = true;
      }

      const key = toKey(record);
      const found = keys.indexes.get(key);

      if (found) {
        return found;
      }
      if (records.length >= limit) {
        throw new Error(l10n.t('This map holds {0} blend records, the most its version takes', records.length.toLocaleString('en-US')));
      }
      records.push(record);
      added.push(record);
      keys.read.push(record);
      keys.indexes.set(key, records.length);
      return records.length;
    },
    added,
  };
};

type Writable = { [index: number]: number; readonly length: number };

export interface BlendSurface {
  width: number;
  height: number;
  tiles: ArrayLike<number>;
  blends: Writable;
  extraBlends: Writable;
  records: readonly MapBlendRecord[];
  classes: readonly MapTextureClass[];
  getClass(tile: number): number | undefined;
  ranks: ArrayLike<number>;
  before: { tiles: ArrayLike<number>; blends: ArrayLike<number>; extraBlends: ArrayLike<number> };
  isRecessed?(index: number): boolean;
}

export interface BlendRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const regenerateBlends = (surface: BlendSurface, rect: BlendRect, index: BlendRecordIndex): void => {
  const { width, height, tiles, ranks, before, records } = surface;
  const classAt = (values: ArrayLike<number>, at: number) => surface.getClass(values[at]);
  const isOver = (over: number, under: number) => {
    const overRank = ranks[over];
    const underRank = ranks[under];

    if (surface.isRecessed && (overRank === 0) !== (underRank === 0)) {
      return overRank === 0 ? surface.isRecessed(under) : !surface.isRecessed(over);
    }
    return overRank > underRank || (overRank === underRank && overRank > 0 && (classAt(tiles, over) ?? -1) > (classAt(tiles, under) ?? -1));
  };
  const toLayers = (textureClass: number, mask: number, x: number, y: number): number[] =>
    getBlendShapes(mask).map((found) => index.find({ tile: getStampedTile(surface.classes[textureClass], x, y), ...found, customEdgeClass: -1 }));

  for (let y = rect.y; y < rect.y + rect.height; y++) {
    for (let x = rect.x; x < rect.x + rect.width; x++) {
      const at = y * width + x;
      const own = classAt(tiles, at);

      if (own === undefined) {
        continue;
      }

      const over = new Map<number, number>();

      getNeighbourMask(width, height, x, y, (neighbour) => {
        const textureClass = classAt(tiles, neighbour);

        if (textureClass !== undefined && textureClass !== own && isOver(neighbour, at)) {
          over.set(textureClass, Math.max(over.get(textureClass) ?? 0, ranks[neighbour]));
        }
        return false;
      });

      const layers: number[] = [];

      if (ranks[at] === 0) {
        const remade = new Set<number>();

        for (const kept of [before.blends[at], before.extraBlends[at]]) {
          const record = kept > 0 ? records[kept - 1] : undefined;
          const textureClass = record && surface.getClass(record.tile);

          if (textureClass === undefined || textureClass === own || over.has(textureClass) || remade.has(textureClass)) {
            continue;
          }

          const now = getNeighbourMask(width, height, x, y, (neighbour) => classAt(tiles, neighbour) === textureClass);
          const then = getNeighbourMask(width, height, x, y, (neighbour) => classAt(before.tiles, neighbour) === textureClass);

          if (now === then && classAt(before.tiles, at) === own) {
            layers.push(kept);
          } else {
            remade.add(textureClass);
            layers.push(...toLayers(textureClass, now, x, y));
          }
        }
      }

      [...over]
        .sort(([classA, rankA], [classB, rankB]) => rankA - rankB || classA - classB)
        .forEach(([textureClass]) => {
          layers.push(...toLayers(textureClass, getNeighbourMask(width, height, x, y, (neighbour) => classAt(tiles, neighbour) === textureClass), x, y));
        });

      const [blend = 0, extraBlend = 0] = layers.slice(-2);

      surface.blends[at] = blend;
      surface.extraBlends[at] = extraBlend;
    }
  }
};
