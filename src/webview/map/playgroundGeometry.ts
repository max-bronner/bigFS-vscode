export interface ScreenBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ProjectedObject {
  id: number;
  at: readonly [number, number] | undefined;
}

export const isPlaceable = (x: number, y: number, playable: readonly [number, number, number, number]): boolean =>
  x >= playable[0] && x <= playable[2] && y >= playable[1] && y <= playable[3];

export const toScreenBox = (from: readonly [number, number], to: readonly [number, number]): ScreenBox => ({
  left: Math.min(from[0], to[0]),
  top: Math.min(from[1], to[1]),
  right: Math.max(from[0], to[0]),
  bottom: Math.max(from[1], to[1]),
});

export const selectInBox = (objects: readonly ProjectedObject[], box: ScreenBox): number[] =>
  objects
    .filter(({ at }) => at && at[0] >= box.left && at[0] <= box.right && at[1] >= box.top && at[1] <= box.bottom)
    .map(({ id }) => id);

export const findNearestObject = (
  objects: readonly ProjectedObject[],
  [x, y]: readonly [number, number],
  radius: number,
): number | undefined => {
  let nearest: { id: number; distance: number } | undefined;

  for (const { id, at } of objects) {
    const distance = at ? Math.hypot(at[0] - x, at[1] - y) : Infinity;

    if (distance <= radius && (!nearest || distance < nearest.distance)) {
      nearest = { id, distance };
    }
  }
  return nearest?.id;
};

export const spreadAround = (
  positions: readonly (readonly [number, number])[],
  [x, y]: readonly [number, number],
): [number, number][] => {
  const count = positions.length || 1;
  const middleX = positions.reduce((sum, [px]) => sum + px, 0) / count;
  const middleY = positions.reduce((sum, [, py]) => sum + py, 0) / count;

  return positions.map(([px, py]) => [x + px - middleX, y + py - middleY]);
};
