import type { AptEdit } from '../../formats/apt/writer/aptEdit';
import type { Instance } from './instance';
import { IDENTITY, apply, invert, multiply } from './scene';
import type { Affine } from './scene';

export const placementOf = (instance: Instance): Affine => [
  ...instance.matrix,
  ...instance.translate,
];

export const absoluteOf = (instance: Instance): Affine => {
  let matrix = IDENTITY;

  for (let at: Instance | undefined = instance; at?.parent; at = at.parent) {
    matrix = multiply(placementOf(at), matrix);
  }
  return matrix;
};

export const moveEdit = (instance: Instance, dx: number, dy: number, parent: Affine): AptEdit => {
  const inParent = invert(parent);
  const [ox, oy] = apply(inParent, [0, 0]);
  const [px, py] = apply(inParent, [dx, dy]);

  return {
    kind: 'placement',
    offset: instance.matrixItem!,
    change: { matrix: instance.matrix, translate: [instance.translate[0] + px - ox, instance.translate[1] + py - oy] },
  };
};
