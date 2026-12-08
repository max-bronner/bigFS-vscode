import type { MapTextureClass } from '../../formats/map/mapBlendTiles';

export interface CellTile {
  textureClass: number;
  uvXY: [number, number];
  uvX1Y1: [number, number];
}

export interface TileLayout {
  getCell(value: number): CellTile | undefined;
}

interface TileRange {
  first: number;
  end: number;
  textureClass: number;
  width: number;
  rows: number;
}

export const createTileLayout = (classes: readonly MapTextureClass[]): TileLayout => {
  const ranges: TileRange[] = classes
    .map((entry, textureClass) => ({
      first: entry.firstTile,
      end: entry.firstTile + entry.tileCount,
      textureClass,
      width: entry.width,
      rows: Math.ceil(entry.tileCount / entry.width),
    }))
    .filter((range) => range.end > range.first && range.width > 0)
    .sort((a, b) => a.first - b.first);

  return {
    getCell(value) {
      const tile = value >> 2;
      const quadrant = value & 3;
      let low = 0;
      let high = ranges.length - 1;

      while (low <= high) {
        const middle = (low + high) >> 1;
        const range = ranges[middle];

        if (range.end <= tile) {
          low = middle + 1;
        } else if (range.first > tile) {
          high = middle - 1;
        } else {
          const local = tile - range.first;
          const column = local % range.width;
          const row = Math.floor(local / range.width);

          if (row >= range.rows) {
            return undefined;
          }

          const u = (column + (quadrant & 1) * 0.5) / range.width;
          const v = 1 - (row + (quadrant >> 1) * 0.5) / range.rows;

          return {
            textureClass: range.textureClass,
            uvXY: [u, v],
            uvX1Y1: [u + 0.5 / range.width, v - 0.5 / range.rows],
          };
        }
      }
      return undefined;
    },
  };
};

export const getStampedTile = (entry: MapTextureClass, x: number, y: number): number => {
  const width = Math.max(entry.width, 1);
  const rows = Math.max(Math.ceil(entry.tileCount / width), 1);
  const halfColumn = x % (width * 2);
  const halfRow = y % (rows * 2);
  const tile = entry.firstTile + (halfRow >> 1) * width + (halfColumn >> 1);

  return (tile << 2) | (halfColumn & 1) | ((halfRow & 1) << 1);
};
