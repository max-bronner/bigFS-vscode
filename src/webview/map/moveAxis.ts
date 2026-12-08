import { roundTo } from './mapModel';
import type { ObjectView } from './protocol';
import type { ObjectPlacementChange } from './selectionEdits';
import type { GroundHeight, WorldPoint } from './selectionShapes';
import { l10n } from '../../core/l10n';

export type MoveAxis = 'free' | 'x' | 'y' | 'height';

export const MOVE_AXES: readonly { axis: MoveAxis; label: string }[] = [
  { axis: 'free', label: l10n.t('Free') },
  { axis: 'x', label: 'X' },
  { axis: 'y', label: 'Y' },
  { axis: 'height', label: l10n.t('Height') },
];

export type AxisKey = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'> & Partial<Pick<KeyboardEvent, 'repeat'>>;

export const getAxisOfKey = (event: AxisKey): MoveAxis | undefined => {
  if (event.ctrlKey || event.metaKey || event.altKey) {
    return undefined;
  }
  return { x: 'x', y: 'y', z: 'height' }[event.key.toLowerCase()] as MoveAxis | undefined;
};

export const toggleAxis = (current: MoveAxis, pressed: MoveAxis): MoveAxis => (current === pressed ? 'free' : pressed);

export const applyAxisKey = (current: MoveAxis, event: AxisKey): MoveAxis | undefined => {
  const pressed = getAxisOfKey(event);

  return pressed && (event.repeat ? current : toggleAxis(current, pressed));
};

export const getEffectiveAxis = (axis: MoveAxis, isShift: boolean, [dx, dy]: readonly [number, number]): MoveAxis =>
  axis === 'free' && isShift ? (Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y') : axis;

export const constrainDelta = ([dx, dy]: readonly [number, number], axis: MoveAxis): [number, number] =>
  axis === 'x' ? [dx, 0] : axis === 'y' ? [0, dy] : axis === 'height' ? [0, 0] : [dx, dy];

export const describeAxis = (axis: MoveAxis): string =>
  axis === 'x' ? l10n.t('along X') : axis === 'y' ? l10n.t('along Y') : axis === 'height' ? l10n.t('height only') : '';

export const raiseObjects = (objects: readonly ObjectView[], indexes: readonly number[], dz: number): ObjectPlacementChange[] =>
  indexes.flatMap((index) => {
    const object = objects[index];

    return object ? [{ index, x: object.x, y: object.y, z: roundTo(object.z + dz), angle: object.angle }] : [];
  });

export const GUIDE_REACH = 400;

const GUIDE_STEPS = 16;

export const buildAxisGuide = (anchor: WorldPoint, axis: MoveAxis, groundHeight: GroundHeight, rise = 0): WorldPoint[] | undefined => {
  const [x, y, z] = anchor;

  if (axis === 'height') {
    const ground = groundHeight(x, y);

    return [
      [x, y, ground],
      [x, y, Math.max(ground, z) + Math.max(0, rise) + 40],
    ];
  }
  if (axis === 'free') {
    return undefined;
  }

  const [ux, uy] = axis === 'x' ? [1, 0] : [0, 1];

  return Array.from({ length: GUIDE_STEPS * 2 + 1 }, (_, at): WorldPoint => {
    const along = ((at - GUIDE_STEPS) / GUIDE_STEPS) * GUIDE_REACH;
    const px = x + ux * along;
    const py = y + uy * along;

    return [px, py, groundHeight(px, py)];
  });
};
