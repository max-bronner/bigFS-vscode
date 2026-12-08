import { TERRAIN_PLANES, type TerrainPatch } from '../../formats/map/mapTerrain';

export const IMPASSABLE_PATCH_MASK = (1 << TERRAIN_PLANES.impassable) | (1 << TERRAIN_PLANES.extraPassable);

export const buildImpassablePatch = (mask: ArrayLike<number>, width: number, height: number, flags: ArrayLike<number>): TerrainPatch | undefined => {
  const columns = Math.max(0, width - 1);
  const rows = Math.max(0, height - 1);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -1;
  let y1 = -1;

  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      if (mask[row * columns + column]) {
        x0 = Math.min(x0, column);
        y0 = Math.min(y0, row);
        x1 = Math.max(x1, column);
        y1 = Math.max(y1, row);
      }
    }
  }
  if (x1 < 0) {
    return undefined;
  }
  const rect = { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
  const planes = new Uint8Array(rect.width * rect.height);
  const impassable = 1 << TERRAIN_PLANES.impassable;

  for (let row = 0; row < rect.height; row++) {
    for (let column = 0; column < rect.width; column++) {
      const x = rect.x + column;
      const y = rect.y + row;

      planes[row * rect.width + column] = mask[y * columns + x] ? impassable : (flags[y * width + x] ?? 0) & IMPASSABLE_PATCH_MASK;
    }
  }
  return { rect, planes, planeMask: IMPASSABLE_PATCH_MASK };
};
