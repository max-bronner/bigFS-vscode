import { isInsidePolygon } from '../../formats/map/mapGround';
import type { AreaPoint } from './areaEdits';
import type { MapThingId } from './mapSelection';
import type { TerrainView } from './protocol';
import { listWaterOutlines, toWaterId, type WaterThing } from './waterEdits';

const getDoubleArea = (points: readonly AreaPoint[]): number =>
  Math.abs(points.reduce((sum, [x, y], at) => {
    const [nx, ny] = points[(at + 1) % points.length];

    return sum + x * ny - nx * y;
  }, 0));

export const findLakeAt = (terrain: TerrainView | undefined, [x, y]: AreaPoint): WaterThing | undefined => {
  let best: { index: number; area: number } | undefined;

  (terrain?.water ?? []).forEach((lake, index) => {
    if (lake.points.length < 3 || !isInsidePolygon(lake.points.map(([px]) => px), lake.points.map(([, py]) => py), x, y)) {
      return;
    }

    const area = getDoubleArea(lake.points);

    if (!best || area < best.area) {
      best = { index, area };
    }
  });
  return best && { target: 'lake', index: best.index };
};

export const listWaterInBox = (
  terrain: TerrainView | undefined,
  toClient: (x: number, y: number) => readonly [number, number] | undefined,
  [left, top, right, bottom]: readonly [number, number, number, number],
): MapThingId[] =>
  listWaterOutlines(terrain)
    .filter(
      ({ points }) =>
        points.length > 0 &&
        points.every(([x, y]) => {
          const at = toClient(x, y);

          return !!at && at[0] >= left && at[0] <= right && at[1] >= top && at[1] <= bottom;
        }),
    )
    .map(({ thing }) => toWaterId(thing));
