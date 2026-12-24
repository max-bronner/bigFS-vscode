import type { PlannedObject } from '../../../formats/map/mapBuilder';
import type { WorldPoint } from '../layoutAnchors';
import { createRandom, type Random } from '../noise';
import type { PlanGrid } from '../plan/planGrid';
import type { CourseStation, WaterCourse } from '../plan/planWaterCourses';
import { getStoneRadius, settleStone } from '../settleStone';
import { CIVILIAN_OWNER } from '../world/objectSets';

export interface FallModel {
  template: string;
  span: number;
  middle: number;
}

export const FALL_MODELS: readonly FallModel[] = [
  { template: 'WaterfallC04', span: 43, middle: 0 },
  { template: 'WaterfallC02', span: 72, middle: -5 },
  { template: 'WideWaterfall01', span: 191, middle: 1 },
];

export const LIP_HEIGHT = 72;
export const FOOT_DEPTH = 9;

export const APRON_SINK = 2;

const SCALES: [number, number] = [0.75, 1.3];
const TALL_SCALE = 2.4;

const TALL_WIDTH = 1.8;

const CASCADE_SCALE = 1.15;
const CASCADE_SWAY = 0.15;

const SHEET_SLACK = 4;

const TUCK = 12;

const FALL_SETBACK = 14;

export const FOOT_SETBACK = FALL_SETBACK + 10;

const POOL_FOAMS: [number, number] = [1, 2];

const ROCK_SCALES: [number, number] = [0.5, 0.7];

const LIP_STONE_GAP = 45;
const LIP_STONE_BACK: [number, number] = [2, 14];

const STRUCK_WIDTH = 90;
const STRUCK_CHANCE = 0.4;

const STONE_OFF_LIP = 14;

const DRESSING = {
  foam: 'WaterRippleSpawn',
  lipRocks: ['DarkRockGrey06', 'DarkRockGrey07', 'DarkRockGrey08'],
  footRocks: ['DarkRockGrey01', 'DarkRockGrey02', 'DarkRockGrey03', 'DarkRockGrey04', 'DarkRockGrey05'],
} as const;

export interface CarvedFall {
  kind: WaterCourse['kind'];
  upper: CourseStation;
  lower: CourseStation;
  surfaces: { upper: number; lower: number };
}

export interface FallSheet {
  model: FallModel;
  offset: number;
  scale: number;
}

export interface FallTier {
  drop: number;
  scale: number;
  sheets: FallSheet[];
}

export interface ShapedFall extends CarvedFall {
  flow: WorldPoint;
  tiers: ShapedTier[];
}

export interface ShapedTier extends FallTier {
  lip: WorldPoint;
  upper: number;
  lower: number;
}

const chooseSheets = (target: number, scale: number, isRagged: boolean, random: Random): FallSheet[] => {
  const [narrow, medium] = FALL_MODELS;

  if (isRagged && target > narrow.span * scale * 1.2) {
    const pieces: { model: FallModel; scale: number }[] = [];
    let filled = 0;

    while (filled < target) {
      const model = target - filled > medium.span * scale && random.next() < 0.3 ? medium : narrow;
      const own = Math.round(scale * (1 + random.next() * 0.12) * 100) / 100;

      pieces.push({ model, scale: own });
      filled += model.span * own * 0.9;
    }
    let left = -filled / 2;

    return pieces.map((piece) => {
      const width = piece.model.span * piece.scale * 0.9;

      left += width;
      return { ...piece, offset: left - width / 2 };
    });
  }
  const most = Math.max(scale, SCALES[1]);
  const model = [...FALL_MODELS].reverse().find((each) => each.span * scale <= target * 1.12) ?? narrow;
  const count = Math.max(1, Math.ceil((target * 0.85) / (model.span * most)));
  const own = Math.round(Math.min(most, Math.max(scale, target / (count * model.span))) * 100) / 100;

  return Array.from({ length: count }, (_, each) => ({ model, scale: own, offset: count > 1 ? (each / (count - 1) - 0.5) * (target - model.span * own) : 0 }));
};

export const chooseFallTiers = (width: number, drop: number, isRagged: boolean, random: Random): FallTier[] => {
  const target = width + TUCK;
  const [narrow] = FALL_MODELS;
  const toScale = (each: number) => Math.round(Math.max(SCALES[0], (each + SHEET_SLACK) / (LIP_HEIGHT + FOOT_DEPTH)) * 100) / 100;
  const toTier = (own: number, sheets: FallSheet[]): FallTier => ({ drop: own, scale: Math.max(...sheets.map((sheet) => sheet.scale)), sheets });
  const whole = toScale(drop);
  const isLong = whole <= TALL_SCALE && narrow.span * whole <= target * TALL_WIDTH;

  if (whole <= SCALES[1] || isLong) {
    return [toTier(drop, chooseSheets(target, whole, isRagged, random))];
  }
  const count = Math.max(2, Math.ceil(whole / CASCADE_SCALE));
  const shares = Array.from({ length: count }, () => 1 + (random.next() - 0.5) * 2 * CASCADE_SWAY);
  const total = shares.reduce((sum, share) => sum + share, 0);

  return shares.map((share) => {
    const own = (drop * share) / total;

    return toTier(own, chooseSheets(target, toScale(own), isRagged, random));
  });
};

export const readGameHeight = (grid: PlanGrid, heights: Float32Array, [x, y]: WorldPoint): number => {
  const [column, row] = grid.toSample(x, y);
  const c = Math.min(grid.width - 1, Math.max(0, column));
  const r = Math.min(grid.height - 1, Math.max(0, row));
  const c0 = Math.min(grid.width - 2, Math.floor(c));
  const r0 = Math.min(grid.height - 2, Math.floor(r));
  const s = c - c0;
  const t = r - r0;
  const at = r0 * grid.width + c0;
  const [h00, h10, h01, h11] = [heights[at], heights[at + 1], heights[at + grid.width], heights[at + grid.width + 1]];

  return s >= t ? h00 + s * (h10 - h00) + t * (h11 - h10) : h00 + t * (h01 - h00) + s * (h11 - h01);
};

export interface FallDressingInput {
  grid: PlanGrid;
  heights: Float32Array;
  falls: readonly ShapedFall[];
  isRagged?: (point: WorldPoint) => boolean;
  seed: number;
}

export const dressFalls = ({ grid, heights, falls, isRagged = () => false, seed }: FallDressingInput): PlannedObject[] => {
  const random = createRandom(seed, 0xfa11);
  const objects: PlannedObject[] = [];
  const groundAt = (point: WorldPoint) => readGameHeight(grid, heights, point);
  const place = (template: string, [x, y]: WorldPoint, angle = random.next() * Math.PI * 2, scale?: number, z?: number) =>
    objects.push({ template, x: Math.round(x), y: Math.round(y), angle, owner: CIVILIAN_OWNER, scale, ...(z === undefined ? {} : { z: Math.round(z * 10) / 10 }) });
  const placeStone = (templates: readonly string[], point: WorldPoint) => {
    const template = templates[random.nextUint32() % templates.length];
    const scale = Math.round((ROCK_SCALES[0] + random.next() * (ROCK_SCALES[1] - ROCK_SCALES[0])) * 100) / 100;
    const sink = settleStone(groundAt, point, getStoneRadius(template) * scale);

    if (sink !== undefined) {
      place(template, point, undefined, scale, sink || undefined);
    }
  };

  for (const { kind, upper, flow, tiers, surfaces } of falls) {
    const across: [number, number] = [-flow[1], flow[0]];
    const facing = Math.atan2(flow[1], flow[0]) + Math.PI / 2;
    const width = upper.halfWidth * 2;

    tiers.forEach(({ lip, upper: level, sheets }) => {
      const at = (along: number, sideways: number): WorldPoint => [lip[0] + flow[0] * along + across[0] * sideways, lip[1] + flow[1] * along + across[1] * sideways];
      const isRim = isRagged(lip);

      for (const sheet of sheets) {
        const jitter = isRim ? (random.next() - 0.5) * 6 : 0;
        const origin = at(FALL_SETBACK + jitter, sheet.offset - sheet.model.middle * sheet.scale);
        const rounded: WorldPoint = [Math.round(origin[0]), Math.round(origin[1])];

        place(sheet.model.template, rounded, facing + (isRim ? (random.next() - 0.5) * 0.12 : 0), sheet.scale === 1 ? undefined : sheet.scale, level - APRON_SINK - LIP_HEIGHT * sheet.scale - groundAt(rounded));
      }
      if (width > STRUCK_WIDTH && random.next() < STRUCK_CHANCE) {
        placeStone(DRESSING.footRocks, at(FOOT_SETBACK + random.next() * 10, (random.next() - 0.5) * width * 0.6));
      }
      for (let sideways = -width / 2 + LIP_STONE_GAP * random.next(); sideways < width / 2; sideways += LIP_STONE_GAP * (0.7 + random.next() * 0.6)) {
        placeStone(DRESSING.lipRocks, at(-LIP_STONE_BACK[0] - random.next() * (LIP_STONE_BACK[1] - LIP_STONE_BACK[0]) - STONE_OFF_LIP, sideways));
      }
      for (const side of [-1, 1]) {
        placeStone(DRESSING.lipRocks, at(-STONE_OFF_LIP - random.next() * 12, side * (width / 2 + 6 + random.next() * 8)));
      }
    });
    const foot = tiers[tiers.length - 1].lip;
    const at = (along: number, sideways: number): WorldPoint => [foot[0] + flow[0] * along + across[0] * sideways, foot[1] + flow[1] * along + across[1] * sideways];
    const downstream = Math.atan2(flow[1], flow[0]) + Math.PI;
    const foams = kind === 'river' ? POOL_FOAMS[0] + (random.nextUint32() % (POOL_FOAMS[1] - POOL_FOAMS[0] + 1)) : POOL_FOAMS[0];

    for (let each = 0; each < foams; each++) {
      const head = at(FALL_SETBACK + 15 + random.next() * 35, (random.next() - 0.5) * width * 0.7);

      place(DRESSING.foam, head, downstream + (random.next() - 0.5) * 0.4, undefined, surfaces.lower - 1 - groundAt(head));
    }
    for (const side of [-1, 1]) {
      for (let rock = 0; rock < 2; rock++) {
        placeStone(DRESSING.footRocks, at(FALL_SETBACK + 22 + random.next() * 50, side * (width / 2 + random.next() * 25)));
      }
    }
  }
  return objects;
};
