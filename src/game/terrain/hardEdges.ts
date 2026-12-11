import type { MapBlendRecord, MapTextureClass } from '../../formats/map/mapBlendTiles';
import { getCellBlend, getCornerRamp } from './cellBlend';
import { createTileLayout } from './tileLayout';

export interface EdgeTextures {
  tiles: ArrayLike<number>;
  blends: ArrayLike<number>;
  extraBlends: ArrayLike<number>;
  cliffs: ArrayLike<number>;
  textureClasses: readonly MapTextureClass[];
  blendRecords: readonly MapBlendRecord[];
}

export const getTerrainTypes = (classes: readonly MapTextureClass[]): number[] => {
  const names = classes.map((entry) => entry.name.toLowerCase());

  return names.map((name) => names.indexOf(name));
};

export const EDGE_ENDS = {
  east: [
    [1, 0],
    [3, 2],
  ],
  north: [
    [2, 0],
    [3, 1],
  ],
} as const;

export interface HardEdgeReader {
  getType(at: number): number;
  getRecordType(index: number): number;
  getRecordCorners(index: number): number;
  getShownType(at: number, corner: number): number;
  getHardEnds(at: number, side: 'east' | 'north'): number;
  isHardEdge(at: number, side: 'east' | 'north'): boolean;
  reread(rect: { x: number; y: number; width: number; height: number }): void;
}

export const createHardEdgeReader = (textures: EdgeTextures, width: number, isRead: (at: number) => boolean = () => true): HardEdgeReader => {
  const layout = createTileLayout(textures.textureClasses);
  const typeIds = getTerrainTypes(textures.textureClasses);
  const types = new Int32Array(textures.tiles.length);
  const recordTypes: number[] = [];
  const recordCorners: number[] = [];

  const readRecord = (index: number) => {
    const records = textures.blendRecords;

    for (let at = recordTypes.length; at < records.length; at++) {
      const blend = getCellBlend(layout, records, at + 1);

      recordTypes.push(blend ? typeIds[blend.tile.textureClass] : -1);
      recordCorners.push(getCornerRamp(records[at]).reduce((mask, value, corner) => (value >= 1 ? mask | (1 << corner) : mask), 0));
    }
    return index - 1;
  };
  const reader: HardEdgeReader = {
    getType(at) {
      if (!types[at]) {
        const tile = isRead(at) ? layout.getCell(Number(textures.tiles[at])) : undefined;

        types[at] = tile && !Number(textures.cliffs[at] ?? 0) ? typeIds[tile.textureClass] + 2 : 1;
      }
      return types[at] - 2;
    },
    getRecordType(index) {
      const at = index > 0 ? readRecord(index) : -1;

      return at >= 0 && at < recordTypes.length ? recordTypes[at] : -1;
    },
    getRecordCorners(index) {
      const at = index > 0 ? readRecord(index) : -1;

      return at >= 0 && at < recordCorners.length ? recordCorners[at] : 0;
    },
    getShownType(at, corner) {
      const type = reader.getType(at);

      if (type < 0) {
        return -1;
      }
      for (const index of [Number(textures.extraBlends[at] ?? 0), Number(textures.blends[at] ?? 0)]) {
        const shown = index ? reader.getRecordType(index) : -1;

        if (shown >= 0 && reader.getRecordCorners(index) & (1 << corner)) {
          return shown;
        }
      }
      return type;
    },
    getHardEnds(at, side) {
      const other = side === 'east' ? at + 1 : at + width;

      if (reader.getType(at) < 0 || reader.getType(other) < 0) {
        return 0;
      }
      return EDGE_ENDS[side].reduce((ends, [corner, otherCorner], end) => (reader.getShownType(at, corner) === reader.getShownType(other, otherCorner) ? ends : ends | (1 << end)), 0);
    },
    isHardEdge: (at, side) => reader.getHardEnds(at, side) !== 0,
    reread(rect) {
      for (let y = Math.max(rect.y, 0); y < rect.y + rect.height; y++) {
        types.fill(0, Math.min(y * width + Math.max(rect.x, 0), types.length), Math.min(y * width + Math.min(rect.x + rect.width, width), types.length));
      }
    },
  };

  return reader;
};
