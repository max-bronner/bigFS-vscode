import type { PlannedObject } from '../../../formats/map/mapBuilder';
import type { WorldPoint } from '../layoutAnchors';
import { createRandom, type Random } from '../noise';
import type { PlanGrid } from '../plan/planGrid';
import type { CourseStation, WaterCourse } from '../plan/planWaterCourses';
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
const FOOT_DEPTH = 9;

const SCALES: [number, number] = [0.75, 1.3];

const TUCK = 12;

const FALL_SETBACK = 12;

const MIST_SETBACK = 10;

const FACE_SEARCH = 25;

const POOL_FOAMS: [number, number] = [1, 2];

const ROCK_SCALES: [number, number] = [0.5, 0.7];

const DRESSING = {
  steam: 'WtrflSteam',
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
  tier: number;
}

export const chooseFallSheets = (width: number, drop: number, isRagged: boolean, random: Random): FallSheet[] => {
  const target = width + TUCK;
  const [narrow, medium, wide] = FALL_MODELS;
  const row: Omit<FallSheet, 'tier'>[] = [];

  if (isRagged && target > narrow.span * SCALES[1]) {
    const pieces: { model: FallModel; scale: number }[] = [];
    let filled = 0;

    while (filled < target) {
      const model = target - filled > medium.span && random.next() < 0.3 ? medium : narrow;
      const scale = Math.round((0.9 + random.next() * 0.2) * 100) / 100;

      pieces.push({ model, scale });
      filled += model.span * scale * 0.95;
    }
    let left = -filled / 2;

    for (const { model, scale } of pieces) {
      row.push({ model, scale, offset: left + (model.span * scale * 0.95) / 2 });
      left += model.span * scale * 0.95;
    }
  } else {
    const model = target >= wide.span * SCALES[0] ? wide : target > narrow.span * SCALES[1] ? medium : narrow;
    const count = Math.max(1, Math.ceil(target / (model.span * SCALES[1])));
    const scale = Math.round(Math.min(SCALES[1], Math.max(SCALES[0], target / (count * model.span))) * 100) / 100;

    for (let each = 0; each < count; each++) {
      row.push({ model, scale, offset: ((each + 0.5) / count - 0.5) * count * model.span * scale });
    }
  }
  const scale = Math.max(...row.map((sheet) => sheet.scale));
  const tiers = Math.max(1, Math.ceil((drop + 2 - FOOT_DEPTH * scale) / (LIP_HEIGHT * scale)));

  return Array.from({ length: tiers }, (_, tier) => row.map((sheet) => ({ ...sheet, tier }))).flat();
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
  falls: readonly CarvedFall[];
  isRagged?: (point: WorldPoint) => boolean;
  seed: number;
}

export const dressFalls = ({ grid, heights, falls, isRagged = () => false, seed }: FallDressingInput): PlannedObject[] => {
  const random = createRandom(seed, 0xfa11);
  const objects: PlannedObject[] = [];
  const groundAt = (point: WorldPoint) => readGameHeight(grid, heights, point);
  const place = (template: string, [x, y]: WorldPoint, angle = random.next() * Math.PI * 2, scale?: number, z?: number) =>
    objects.push({ template, x: Math.round(x), y: Math.round(y), angle, owner: CIVILIAN_OWNER, scale, ...(z === undefined ? {} : { z: Math.round(z * 10) / 10 }) });

  for (const { kind, upper, lower, surfaces } of falls) {
    const step: WorldPoint = [(upper.point[0] + lower.point[0]) / 2, (upper.point[1] + lower.point[1]) / 2];
    const length = Math.hypot(lower.point[0] - upper.point[0], lower.point[1] - upper.point[1]) || 1;
    const flow: [number, number] = [(lower.point[0] - upper.point[0]) / length, (lower.point[1] - upper.point[1]) / length];
    const across: [number, number] = [-flow[1], flow[0]];
    const fromStep = (alongFlow: number, sideways: number): WorldPoint => [step[0] + flow[0] * alongFlow + across[0] * sideways, step[1] + flow[1] * alongFlow + across[1] * sideways];
    let face = 0;
    let steepest = -Infinity;

    for (let along = -FACE_SEARCH; along <= FACE_SEARCH; along += 2) {
      const drop = groundAt(fromStep(along - 5, 0)) - groundAt(fromStep(along + 5, 0));

      if (drop > steepest) {
        steepest = drop;
        face = along;
      }
    }
    const at = (alongFlow: number, sideways: number): WorldPoint => fromStep(face + alongFlow, sideways);
    const width = upper.halfWidth * 2;
    const drop = surfaces.upper - surfaces.lower;
    const isRim = isRagged(step);
    const facing = Math.atan2(flow[1], flow[0]) + Math.PI / 2;

    for (const sheet of chooseFallSheets(width, drop, isRim, random)) {
      const jitter = isRim ? (random.next() - 0.5) * 10 : 0;
      const origin = at(FALL_SETBACK + jitter, sheet.offset - sheet.model.middle * sheet.scale);
      const rounded: WorldPoint = [Math.round(origin[0]), Math.round(origin[1])];
      const lip = surfaces.upper - sheet.tier * LIP_HEIGHT * sheet.scale;

      place(sheet.model.template, rounded, facing + (isRim ? (random.next() - 0.5) * 0.12 : 0), sheet.scale === 1 ? undefined : sheet.scale, lip - LIP_HEIGHT * sheet.scale - groundAt(rounded));
    }
    const mists = kind === 'river' ? 2 + (random.next() < 0.5 ? 1 : 0) : 1;

    for (let each = 0; each < mists; each++) {
      place(DRESSING.steam, at(FALL_SETBACK + MIST_SETBACK, mists > 1 ? (each / (mists - 1) - 0.5) * width * 0.6 : 0), facing);
    }
    const downstream = Math.atan2(flow[1], flow[0]) + Math.PI;
    const foams = kind === 'river' ? POOL_FOAMS[0] + (random.nextUint32() % (POOL_FOAMS[1] - POOL_FOAMS[0] + 1)) : POOL_FOAMS[0];

    for (let each = 0; each < foams; each++) {
      const head = at(FALL_SETBACK + 15 + random.next() * 35, (random.next() - 0.5) * width * 0.7);

      place(DRESSING.foam, head, downstream + (random.next() - 0.5) * 0.4, undefined, surfaces.lower - 1 - groundAt(head));
    }
    for (const side of [-1, 1]) {
      place(DRESSING.lipRocks[random.nextUint32() % DRESSING.lipRocks.length], at(-25, side * (upper.halfWidth + 25)), undefined, ROCK_SCALES[0] + random.next() * (ROCK_SCALES[1] - ROCK_SCALES[0]));
      for (let rock = 0; rock < 2; rock++) {
        place(DRESSING.footRocks[random.nextUint32() % DRESSING.footRocks.length], at(FALL_SETBACK + random.next() * 60, side * (upper.halfWidth + 10 + random.next() * 25)), undefined, ROCK_SCALES[0] + random.next() * (ROCK_SCALES[1] - ROCK_SCALES[0]));
      }
    }
  }
  return objects;
};
