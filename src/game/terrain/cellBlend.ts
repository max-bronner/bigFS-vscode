import type { MapBlendRecord } from '../../formats/map/mapBlendTiles';
import type { CellTile, TileLayout } from './tileLayout';

export interface CellBlend {
  tile: CellTile;
  ramp: [number, number, number, number];
}

export const getCornerRamp = (
  record: MapBlendRecord,
): [number, number, number, number] => {
  const sign = record.inverted ? -1 : 1;
  let ex: number;
  let ey: number;

  if (record.horizontal) {
    [ex, ey] = [sign, 0];
  } else if (record.vertical) {
    [ex, ey] = [0, sign];
  } else if (record.rightDiagonal) {
    [ex, ey] = [1, sign];
  } else if (record.leftDiagonal) {
    [ex, ey] = [-1, sign];
  } else {
    return [0, 0, 0, 0];
  }

  const long = record.longDiagonal !== 0 && (record.rightDiagonal || record.leftDiagonal);
  const k = 1 - (ex > 0 ? 1 : 0) - (ey > 0 ? 1 : 0) + (long ? 1 : 0);

  return [k, ex + k, ey + k, ex + ey + k];
};

export const getCellBlend = (
  layout: TileLayout,
  records: readonly MapBlendRecord[],
  index: number,
): CellBlend | undefined => {
  const record = index > 0 ? records[index - 1] : undefined;

  if (!record || record.tile < 0 || record.tile > 0xffff) {
    return undefined;
  }

  const tile = layout.getCell(record.tile);
  const ramp = getCornerRamp(record);

  return tile && ramp.some((value) => value >= 1) ? { tile, ramp } : undefined;
};
