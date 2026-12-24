import type { WorldPoint } from '../layoutAnchors';
import type { Random } from '../noise';
import { drawOne, pickOne, type SceneFrame } from './sceneFrame';
import type { FieldKit } from './sceneKits';

const SECTION = 30;

const LONG_SIDE: readonly [number, number] = [5, 8];
const SHORT_SIDE: readonly [number, number] = [3, 5];

const GATE = 2;
const MISSING_CHANCE = 0.05;

const FENCED_CHANCE = 0.4;
const PART_FENCED_CHANCE = 0.35;

const BROKEN_CHANCE = 0.22;

const HEADLAND = 9;
const CROP_EDGE = 14;

const ROW_GAP = 24;
const PLANT_SWAY = 0.12;

const FROM_FARM: readonly [number, number] = [150, 210];

const MARGIN = 14;

const TRIES = 40;

export interface PlannedField {
  centre: WorldPoint;
  half: readonly [number, number];
  textures: readonly string[];
}

export interface FieldInput {
  random: Random;
  farm: WorldPoint;
  kit: FieldKit;
  isOpen(point: WorldPoint): boolean;
  createFrame(centre: WorldPoint): SceneFrame;
}

export const layField = ({ random, farm, kit, isOpen, createFrame }: FieldInput): PlannedField | undefined => {
  const pickBetween = ([low, high]: readonly [number, number]) => low + Math.floor(random.next() * (high - low + 1));
  const crop = pickOne(kit.crops, random);
  const long = pickBetween(LONG_SIDE);
  const short = pickBetween(SHORT_SIDE);
  const [columns, rows] = random.next() < 0.75 ? [long, short] : [short, long];
  const [halfX, halfY] = [(columns * SECTION) / 2, (rows * SECTION) / 2];
  const isFree = ([x, y]: WorldPoint) => {
    for (let dy = -halfY - MARGIN; dy <= halfY + MARGIN; dy += 10) {
      for (let dx = -halfX - MARGIN; dx <= halfX + MARGIN; dx += 10) {
        if (!isOpen([x + dx, y + dy])) {
          return false;
        }
      }
    }
    return true;
  };
  let centre: WorldPoint | undefined;

  for (let tries = 0; tries < TRIES && !centre; tries++) {
    const side = Math.floor(random.next() * 4);
    const away = FROM_FARM[0] + (FROM_FARM[1] - FROM_FARM[0]) * random.next();
    const along = (random.next() - 0.5) * 2 * 60;
    const at: WorldPoint = side % 2 ? [farm[0] + along, farm[1] + (side === 1 ? 1 : -1) * (away + halfY)] : [farm[0] + (side === 0 ? 1 : -1) * (away + halfX), farm[1] + along];

    centre = isFree(at) ? [Math.round(at[0] / 10) * 10, Math.round(at[1] / 10) * 10] : undefined;
  }
  if (!crop || !centre) {
    return undefined;
  }
  const frame = createFrame(centre);

  const fenced = random.next();

  if (fenced < FENCED_CHANCE + PART_FENCED_CHANCE) {
    const isWhole = fenced < FENCED_CHANCE;
    const first = Math.floor(random.next() * 4);
    const sides = isWhole ? [0, 1, 2, 3] : Array.from({ length: pickBetween([1, 3]) }, (_, at) => (first + at) % 4);

    layFence(frame, kit.fence, columns, rows, [farm[0] - centre[0], farm[1] - centre[1]], sides, isWhole ? MISSING_CHANCE : BROKEN_CHANCE);
  }
  layCrop(frame, crop, halfX - HEADLAND - CROP_EDGE, halfY - HEADLAND - CROP_EDGE);
  for (let each = 1 + Math.floor(random.next() * 3), side = random.next() < 0.5 ? -1 : 1; each > 0 && kit.stacks.length; each--) {
    frame.lay(drawOne(kit.stacks, frame), side * (halfX - 22 - random.next() * 10), halfY - 24 - (each - 1) * 22, random.next() * Math.PI * 2);
  }
  return { centre, half: [halfX - HEADLAND, halfY - HEADLAND], textures: crop.textures };
};

const layFence = (frame: SceneFrame, fence: string, columns: number, rows: number, [toFarmX, toFarmY]: WorldPoint, sides: readonly number[], missing: number): void => {
  const { random } = frame;
  const [halfX, halfY] = [(columns * SECTION) / 2, (rows * SECTION) / 2];
  const gateSide = Math.abs(toFarmX) / halfX > Math.abs(toFarmY) / halfY ? (toFarmX > 0 ? 0 : 2) : toFarmY > 0 ? 1 : 3;

  for (const side of sides) {
    const count = side % 2 ? columns : rows;
    const gate = side === gateSide ? Math.floor(random.next() * (count - GATE + 1)) : -GATE;

    for (let section = 0; section < count; section++) {
      if ((section >= gate && section < gate + GATE) || random.next() < missing) {
        continue;
      }
      const along = (section + 0.5) * SECTION - (count * SECTION) / 2;
      const across = side < 2 ? 1 : -1;

      frame.lay(fence, side % 2 ? along : across * halfX, side % 2 ? across * halfY : along, (side % 2 ? 0 : Math.PI / 2) + (random.next() - 0.5) * 0.06);
    }
  }
};

const layCrop = (frame: SceneFrame, { plants, spacing, fill }: FieldKit['crops'][number], halfX: number, halfY: number): void => {
  const { random } = frame;
  const kinds = [drawOne(plants, frame), drawOne(plants, frame)];
  const rows = Math.floor((2 * halfY) / ROW_GAP) + 1;
  const step = plants.length ? Math.max(1, spacing) : Infinity;

  for (let row = 0; row < rows; row++) {
    const y = -((rows - 1) * ROW_GAP) / 2 + row * ROW_GAP;

    for (let x = -halfX; x <= halfX; x += step) {
      if (random.next() < fill) {
        frame.lay(kinds[row < rows / 2 ? 0 : 1], x + (random.next() - 0.5) * 2 * PLANT_SWAY * step, y + (random.next() - 0.5) * 2 * PLANT_SWAY * ROW_GAP, random.next() * Math.PI * 2);
      }
    }
  }
};
