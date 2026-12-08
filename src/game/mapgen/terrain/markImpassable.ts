import { findStandingCell, labelRegions } from '../../../formats/map/mapCheck';
import { CLIFF, DEEP, WET, readGround, type GroundWater, type MapGround } from '../../../formats/map/mapGround';
import { isCliffCell } from '../../../formats/map/mapTerrain';
import type { WorldPoint } from '../layoutAnchors';

export interface ImpassableInput {
  width: number;
  height: number;
  border: number;
  samples: Uint16Array;
  verticalScale: number;
  barriers: Uint8Array;
  origins: readonly WorldPoint[];
  water: readonly GroundWater[];
  markUnreachable?: boolean;
  decks?: Uint8Array;
}

export interface ImpassablePlane {
  planes: Uint8Array;
  unreachable: number;
  ground: MapGround;
  walked: MapGround;
}

export const walkOverDecks = (ground: MapGround, decks: Uint8Array | undefined, width: number): MapGround => {
  if (!decks?.some((value) => value)) {
    return ground;
  }
  const flags = Uint8Array.from(ground.flags);

  for (let row = 0; row < ground.rows; row++) {
    for (let column = 0; column < ground.columns; column++) {
      if (decks[row * width + column]) {
        flags[row * ground.columns + column] &= ~(CLIFF | WET | DEEP);
      }
    }
  }
  return { ...ground, flags };
};

export const readShapedGround = (input: Pick<ImpassableInput, 'width' | 'height' | 'border' | 'samples' | 'verticalScale' | 'water'>, planes: Uint8Array): MapGround =>
  readGround({
    width: input.width,
    height: input.height,
    border: input.border,
    boundaries: [[input.width - 2 * input.border, input.height - 2 * input.border]],
    samples: input.samples,
    verticalScale: input.verticalScale,
    planes,
  }, input.water);

export const markImpassable = (input: ImpassableInput): ImpassablePlane => {
  const { width, height, samples, barriers } = input;
  const planes = new Uint8Array(width * height);
  const sample = (x: number, y: number) => samples[Math.min(y, height - 1) * width + Math.min(x, width - 1)];

  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const at = y * width + x;
      const isBarrier = barriers[at] || barriers[at + 1] || barriers[at + width] || barriers[at + width + 1];

      planes[at] = isBarrier || isCliffCell(sample, input.verticalScale, x, y) ? 1 : 0;
    }
  }
  let ground = readShapedGround(input, planes);
  let unreachable = 0;

  if (input.markUnreachable !== false) {
    const labels = labelRegions(walkOverDecks(ground, input.decks, width));
    const reached = new Set<number>();

    for (const [x, y] of input.origins) {
      const cell = findStandingCell(ground, x, y);

      if (cell >= 0 && labels[cell]) {
        reached.add(labels[cell]);
      }
    }
    if (!reached.size) {
      const sizes = new Map<number, number>();

      labels.forEach((label) => label && sizes.set(label, (sizes.get(label) ?? 0) + 1));
      const largest = [...sizes].sort((a, b) => b[1] - a[1])[0];

      if (largest) {
        reached.add(largest[0]);
      }
    }
    labels.forEach((label, cell) => {
      if (label && !reached.has(label)) {
        const column = cell % ground.columns;
        const row = (cell - column) / ground.columns;

        planes[row * width + column] = 1;
        unreachable++;
      }
    });
    if (unreachable) {
      ground = readShapedGround(input, planes);
    }
  }
  return { planes, unreachable, ground, walked: walkOverDecks(ground, input.decks, width) };
};
