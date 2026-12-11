import { CLIFF_RANGE, PAINTED_BIT, TERRAIN_PLANES, isCliffCell } from '../../../formats/map/mapTerrain';
import type { BrushFootprint, CellRect } from './brushCore';
import { l10n } from '../../../core/l10n';

export type PassabilityMode = 'impassable' | 'passable' | 'impassableToPlayers' | 'narrowPassage' | 'notTaintable' | 'flammability';

export const PASSABILITY_MODES: readonly { mode: PassabilityMode; label: string }[] = [
  { mode: 'impassable', label: l10n.t('Impassable') },
  { mode: 'passable', label: l10n.t('Passable') },
  { mode: 'impassableToPlayers', label: l10n.t('Impassable to players') },
  { mode: 'narrowPassage', label: l10n.t('Narrow passage') },
  { mode: 'notTaintable', label: l10n.t('Not taintable') },
  { mode: 'flammability', label: l10n.t('Flammability') },
];

export const FLAMMABILITY_VALUES: readonly { value: number; label: string }[] = [
  { value: 0, label: l10n.t('Fire resistant') },
  { value: 1, label: l10n.t('Grass') },
  { value: 2, label: l10n.t('Highly flammable') },
  { value: 3, label: l10n.t('Undefined') },
];

export interface PlaneWrite {
  mask: number;
  bits: number;
}

const bit = (plane: number) => 1 << plane;

export const getPlaneWrite = (mode: PassabilityMode, isInverted: boolean, planes: number): PlaneWrite | undefined => {
  const impassable = bit(TERRAIN_PLANES.impassable);
  const extra = TERRAIN_PLANES.extraPassable < planes ? bit(TERRAIN_PLANES.extraPassable) : 0;

  switch (mode) {
    case 'impassable':
      return isInverted ? { mask: impassable, bits: 0 } : { mask: impassable | extra, bits: impassable };
    case 'passable':
      return isInverted ? (extra ? { mask: extra, bits: 0 } : undefined) : { mask: impassable | extra, bits: extra };
    case 'flammability':
      return undefined;
    default: {
      const plane = TERRAIN_PLANES[mode];

      return plane < planes ? { mask: bit(plane), bits: isInverted ? 0 : bit(plane) } : undefined;
    }
  }
};

export const isModeAvailable = (mode: PassabilityMode, planes: number, hasFlammability: boolean): boolean =>
  mode === 'flammability' ? hasFlammability : getPlaneWrite(mode, false, planes) !== undefined;

export const paintPlanes = (flags: Uint8Array, width: number, footprint: BrushFootprint, write: PlaneWrite): CellRect => {
  const painted = write.mask & bit(TERRAIN_PLANES.impassable) ? PAINTED_BIT : 0;

  forEachReached(width, footprint, (index) => {
    flags[index] = (flags[index] & ~write.mask) | (write.bits & write.mask) | painted;
  });
  return footprint.rect;
};

export const paintFlammability = (values: Uint8Array, width: number, footprint: BrushFootprint, value: number): CellRect => {
  forEachReached(width, footprint, (index) => {
    values[index] = value;
  });
  return footprint.rect;
};

const forEachReached = (width: number, { rect, weights }: BrushFootprint, visit: (index: number) => void) => {
  for (let row = 0; row < rect.height; row++) {
    for (let column = 0; column < rect.width; column++) {
      if (weights[row * rect.width + column] > 0) {
        visit((rect.y + row) * width + rect.x + column);
      }
    }
  }
};

export const recomputeCliffPlane = (
  before: ArrayLike<number>,
  beforeFlags: ArrayLike<number>,
  after: ArrayLike<number>,
  flags: Uint8Array,
  width: number,
  height: number,
  rect: CellRect,
  scale: number,
  cliffRange = CLIFF_RANGE,
): void => {
  if (cliffRange <= 0) {
    return;
  }

  const x0 = Math.max(rect.x - 1, 0);
  const y0 = Math.max(rect.y - 1, 0);
  const x1 = Math.min(rect.x + rect.width - 1, width - 2);
  const y1 = Math.min(rect.y + rect.height - 1, height - 2);
  const sampleBefore = (x: number, y: number) => before[y * width + x];
  const sampleAfter = (x: number, y: number) => after[y * width + x];

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const index = y * width + x;

      if (flags[index] & PAINTED_BIT) {
        continue;
      }

      const isCliff = isCliffCell(sampleAfter, scale, x, y, cliffRange);
      const isBlocked = isCliff === isCliffCell(sampleBefore, scale, x, y, cliffRange) ? (beforeFlags[index] & 1) !== 0 : isCliff;

      flags[index] = isBlocked ? flags[index] | 1 : flags[index] & ~1;
    }
  }
};
