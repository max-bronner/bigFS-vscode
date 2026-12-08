import type { W3dBlend } from "../../formats/w3d/w3dMaterialTypes";

interface OrderedDraw {
  blend: W3dBlend;
  sortLevel: number;
  distance: number;
}

export const orderDraws = <T extends OrderedDraw>(draws: readonly T[]): T[] => {
  const blended = draws.filter(({ blend }) => blend !== "opaque");

  return [
    ...draws.filter(({ blend }) => blend === "opaque"),
    ...blended.filter(({ sortLevel }) => sortLevel > 0).sort((a, b) => b.sortLevel - a.sortLevel),
    ...blended.filter(({ sortLevel }) => sortLevel <= 0).sort((a, b) => b.distance - a.distance),
  ];
};

export const getPositionsCentre = (positions: ArrayLike<number>): [number, number, number] => {
  if (positions.length < 3) {
    return [0, 0, 0];
  }

  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];

  for (let at = 0; at + 2 < positions.length; at += 3) {
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], positions[at + axis]);
      max[axis] = Math.max(max[axis], positions[at + axis]);
    }
  }
  return [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
};
