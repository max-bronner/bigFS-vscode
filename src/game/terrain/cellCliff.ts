import type { MapCliffRecord } from '../../formats/map/mapBlendTiles';
import type { TileLayout } from './tileLayout';

export type QuadUvs = [[number, number], [number, number], [number, number], [number, number]];

export interface CellCliff {
  textureClass: number;
  uvs: QuadUvs;
}

const SLOT_TO_CORNER = [0, 1, 3, 2];

export const getCliffRecordClass = (layout: TileLayout, record: MapCliffRecord | undefined): number | undefined =>
  record && record.tile >= 0 && record.tile <= 0xffff
    ? layout.getCell(record.tile)?.textureClass
    : undefined;

export const getCellCliff = (
  layout: TileLayout,
  records: readonly MapCliffRecord[],
  index: number,
  layerClass: number | undefined,
): CellCliff | undefined => {
  const record = index > 0 ? records[index - 1] : undefined;
  const textureClass = getCliffRecordClass(layout, record);

  if (!record || textureClass === undefined || textureClass !== layerClass) {
    return undefined;
  }

  const uvs: QuadUvs = [[0, 0], [0, 0], [0, 0], [0, 0]];

  SLOT_TO_CORNER.forEach((corner, slot) => {
    uvs[corner] = [record.uvs[slot * 2] ?? 0, record.uvs[slot * 2 + 1] ?? 0];
  });
  return { textureClass, uvs };
};

export const getMapCliffClass = (
  layout: TileLayout,
  records: readonly MapCliffRecord[],
): number | undefined => getCliffRecordClass(layout, records[0]);

const STRETCH_LIMIT = 1.5;
const TILE_LIMIT = 4;
const TALL_STRETCH_LIMIT = 2;
const DIAMOND_STRETCH_LIMIT = 2.4;

export const stretchUvs = (
  uvXY: [number, number],
  uvX1Y1: [number, number],
  heights: [number, number, number, number],
  reliefPerSample: number,
): QuadUvs | undefined => {
  const [lowU, highU] = [uvXY[0], uvX1Y1[0]];
  const [lowV, highV] = [uvX1Y1[1], uvXY[1]];
  let u = [lowU, highU, highU, lowU];
  let v = [highV, highV, lowV, lowV];
  const low = Math.min(...heights);
  const high = Math.max(...heights);
  const span = high - low;
  const relief = span * reliefPerSample;

  if (Number.isNaN(relief) || relief < STRETCH_LIMIT) {
    return undefined;
  }

  const belowLimit = low + Math.trunc((span * 2 + 1) / 3);
  const aboveLimit = low + Math.trunc((span + 1) / 3);
  const below = heights.filter((value) => value < belowLimit).length;
  const above = heights.filter((value) => value > aboveLimit).length;

  if (above !== 1 && below !== 1 && (above !== 2 || below !== 2) && relief < DIAMOND_STRETCH_LIMIT) {
    return undefined;
  }

  const step = 1 / Math.min(Math.max(TILE_LIMIT / relief, 1), TILE_LIMIT);
  const pushOddCorner = (target: number) => {
    const slot = heights.indexOf(target);

    v[slot] = slot < 2 ? lowV + step : highV - step;
  };

  if (below === 1 || above > below) {
    pushOddCorner(low);
  } else if (above === 1 || below > above) {
    pushOddCorner(high);
  } else {
    if (relief < TALL_STRETCH_LIMIT) {
      return undefined;
    }

    const edge = (a: number, b: number) => {
      const rise = (heights[a] - heights[b]) * reliefPerSample;
      const length = Math.sqrt(1 + rise * rise);

      return length < STRETCH_LIMIT ? 1 : Math.min(length, TILE_LIMIT);
    };
    const dx = edge(3, 2) * (highU - lowU);
    const dy = edge(3, 0) * (highV - lowV);

    u = [lowU, lowU + dx, lowU + dx, lowU];
    v = [lowV + dy, lowV + dy, lowV, lowV];
    u[1] = lowU + edge(1, 0) * (highU - lowU);
    v[1] = lowV + edge(2, 1) * (highV - lowV);
  }

  const lift = Math.max(0, ...v.map((value) => -value));

  v = v.map((value) => value + lift);

  const dropU = Math.max(0, ...u.map((value) => value - 1));
  const dropV = Math.max(0, ...v.map((value) => value - 1));

  u = u.map((value) => value - dropU);
  v = v.map((value) => value - dropV);

  return [
    [u[0], v[0]],
    [u[1], v[1]],
    [u[3], v[3]],
    [u[2], v[2]],
  ];
};
