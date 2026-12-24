import { getSegmentDistance } from '../../../core/getSegmentDistance';
import type { WorldPoint } from '../layoutAnchors';
import { createRandom, getFractalNoise } from '../noise';
import type { PlanGrid } from '../plan/planGrid';
import type { CarvedRibbon, CarvedStandingWater } from './carveWater';
import { chooseFallTiers, readGameHeight, type CarvedFall, type ShapedFall, type ShapedTier } from './dressFalls';

const LIP_SEARCH: readonly [number, number] = [-110, 130];

const PAST_LIP = 14;
const PAST_LIP_SHARE = 0.65;

const HOLDING_SHARE = 0.3;

const RUN_DEPTH = 7;
const LIP_DEPTH = 2.5;

const LIP_RUN = 30;

const POOL_DEPTH = 8;
const POOL_REACH = 45;

const APRON = 70;
const LEDGE_MARGIN = 8;

const SHORE_SEARCH = 160;

const BANK = 14;
const SHOULDER = 34;

const SHOULDER_RISE: readonly [number, number] = [4, 16];

const NOTCH: readonly [number, number] = [14, 34];
const MOST_CUT_BACK = 150;
const ALONG_FLOW = 0.9;

const RIM_BACK = 240;
const RIM_AHEAD = 140;
const RIM_ASIDE = 12;

const NOTCH_CLEAR = 16;
const NOTCH_FLARE = 0.6;
const MOST_FLARE = 55;

const NOTCH_JAG = 11;
const NOTCH_JAG_SCALE = 34;

const BANK_GRADIENT = 0.5;
const BANK_REACH = 110;

const RIBBON_OVER = 9;

const CAP_DEPTH = 25;

const LEVEL_GAP = 1.5;

const RIBBON_NEAR = 45;

export interface FallShapingInput {
  grid: PlanGrid;
  heights: Float32Array;
  falls: readonly CarvedFall[];
  ribbons: CarvedRibbon[];
  standing: CarvedStandingWater[];
  isRagged?: (point: WorldPoint) => boolean;
  isOpenWater?: (point: WorldPoint) => boolean;
  seed: number;
}

export const shapeFalls = ({ grid, heights, falls, ribbons, standing, isRagged = () => false, isOpenWater = () => false, seed }: FallShapingInput): ShapedFall[] => {
  const random = createRandom(seed, 0xfa12);

  return falls.map((fall) => {
    const { upper, lower, surfaces } = fall;
    const step: WorldPoint = [(upper.point[0] + lower.point[0]) / 2, (upper.point[1] + lower.point[1]) / 2];
    const length = Math.hypot(lower.point[0] - upper.point[0], lower.point[1] - upper.point[1]) || 1;
    const flow: WorldPoint = [(lower.point[0] - upper.point[0]) / length, (lower.point[1] - upper.point[1]) / length];
    const at = (along: number): WorldPoint => [step[0] + flow[0] * along, step[1] + flow[1] * along];
    const drop = surfaces.upper - surfaces.lower;
    const width = upper.halfWidth * 2;
    const pastLip = surfaces.upper - Math.max(PAST_LIP, drop * PAST_LIP_SHARE);
    let first = LIP_SEARCH[0];

    while (first < 0 && readGameHeight(grid, heights, at(first + 10)) <= pastLip) {
      first += 2;
    }
    while (first < LIP_SEARCH[1] && readGameHeight(grid, heights, at(first + 10)) > pastLip) {
      first += 2;
    }
    first = first >= LIP_SEARCH[1] ? 0 : first;

    const fallsAway = first;
    const planned = chooseFallTiers(width, drop, isRagged(step), random);
    const holding = surfaces.upper - Math.max(PAST_LIP, drop * HOLDING_SHARE);
    const rims = [-1, 1].flatMap((side) => {
      const off = side * (upper.halfWidth + BANK + RIM_ASIDE);
      const heightAt = (along: number) => readGameHeight(grid, heights, [at(along)[0] - flow[1] * off, at(along)[1] + flow[0] * off]);
      let along = first - RIM_BACK;

      if (heightAt(along) <= holding) {
        return [];
      }
      while (along < first + RIM_AHEAD && heightAt(along + 10) > holding) {
        along += 5;
      }
      return along < first + RIM_AHEAD ? [along] : [];
    });
    const run = planned.slice(1).reduce((sum, tier) => sum + APRON * tier.scale + LEDGE_MARGIN, 0);
    const notch = NOTCH[0] + (NOTCH[1] - NOTCH[0]) * random.next();

    if (rims.length) {
      const wanted = Math.max(first - MOST_CUT_BACK - run, Math.min(first - run, Math.min(...rims) - notch - run));
      const course = ribbons.filter((ribbon) => Math.abs(ribbon.height - surfaces.upper) < LEVEL_GAP);
      const isOnCourse = (point: WorldPoint) =>
        course.some(({ lines }) =>
          lines.slice(1).some((line, index) => {
            const [from, to] = [getMiddle(lines[index]), getMiddle(line)];
            const along = Math.abs((to[0] - from[0]) * flow[0] + (to[1] - from[1]) * flow[1]);

            return getSegmentDistance(point, from, to) <= upper.halfWidth * 0.6 && along >= Math.hypot(to[0] - from[0], to[1] - from[1]) * ALONG_FLOW;
          }),
        );

      while (first > wanted && isOnCourse(at(first - 10)) && isOnCourse(at(first - LIP_RUN * 2))) {
        first -= 10;
      }
    }
    const tiers: ShapedTier[] = [];
    let along = first;
    let surface = surfaces.upper;

    for (const tier of planned) {
      const below = tiers.length === planned.length - 1 ? surfaces.lower : surface - tier.drop;

      along += tiers.length ? APRON * tier.scale + LEDGE_MARGIN : 0;
      tiers.push({ ...tier, lip: at(along), upper: surface, lower: below });
      surface = below;
    }
    const last = along;
    const lips = tiers.map((_, index) => (tiers[index].lip[0] - step[0]) * flow[0] + (tiers[index].lip[1] - step[1]) * flow[1]);
    const halfWidth = upper.halfWidth;
    let shore = 0;

    while (shore < SHORE_SEARCH && !isOpenWater(at(last + shore))) {
      shore += 5;
    }
    const isToShore = shore < SHORE_SEARCH;
    const pool = Math.max(POOL_REACH, fallsAway - last + POOL_REACH, isToShore ? shore + 15 : 0);
    const [cx, cy] = grid.toSample(...step);
    const reach = Math.ceil((Math.max(Math.abs(first) + LIP_RUN * 2, Math.abs(last) + pool) + halfWidth + BANK + Math.max(BANK_REACH, SHOULDER + MOST_FLARE)) / 10) + 1;

    for (let row = Math.max(0, Math.floor(cy - reach)); row <= Math.min(grid.height - 1, Math.ceil(cy + reach)); row++) {
      for (let column = Math.max(0, Math.floor(cx - reach)); column <= Math.min(grid.width - 1, Math.ceil(cx + reach)); column++) {
        const [x, y] = grid.toWorld(column, row);
        const downstream = (x - step[0]) * flow[0] + (y - step[1]) * flow[1];
        const sideways = Math.abs((x - step[0]) * flow[1] - (y - step[1]) * flow[0]);
        const sample = row * grid.width + column;

        if (downstream < Math.min(0, first) - LIP_RUN || downstream > last + pool) {
          continue;
        }
        const tier = lips.findIndex((lip) => downstream <= lip);

        const side = Math.sign((x - step[0]) * flow[1] - (y - step[1]) * flow[0]) || 1;
        const jag = (getFractalNoise(x + side * 331, y, NOTCH_JAG_SCALE, seed ^ 0x707c, 2) - 0.5) * 2;
        const opened = downstream - first - NOTCH_CLEAR;
        const flare = opened > 0 ? Math.min(MOST_FLARE, opened * NOTCH_FLARE * (1 + jag * 0.9)) + Math.max(0, jag) * NOTCH_JAG : 0;

        if (sideways > halfWidth + 2 && sideways <= halfWidth + 2 + flare) {
          const floor = tier < 0 ? surfaces.lower - 2 : tiers[tier].upper + 1 + jag * 4;

          heights[sample] = Math.min(heights[sample], floor);
        } else if (sideways <= halfWidth + 2) {
          if (tier < 0) {
            heights[sample] = Math.min(heights[sample], surfaces.lower - POOL_DEPTH);
          } else {
            const toLip = lips[tier] - downstream;
            const depth = LIP_DEPTH + (RUN_DEPTH - LIP_DEPTH) * Math.min(1, toLip / LIP_RUN);

            heights[sample] = tier || toLip < LIP_RUN || heights[sample] > tiers[tier].upper - depth ? tiers[tier].upper - depth : heights[sample];
          }
        } else if (tier >= 0 && sideways <= halfWidth + BANK + BANK_REACH) {
          const rough = getFractalNoise(x, y, 45, seed ^ 0xca5c, 2);
          const rise = tier ? SHOULDER_RISE[0] + (SHOULDER_RISE[1] - SHOULDER_RISE[0]) * rough : 3;
          const share = Math.max(0, (sideways - halfWidth - BANK * (0.6 + rough * 0.8)) / SHOULDER);
          const top = tiers[tier].upper + rise;

          if (heights[sample] > pastLip) {
            heights[sample] = Math.max(heights[sample], top - Math.max(0, sideways - halfWidth - BANK) * BANK_GRADIENT * (0.7 + rough * 0.6));
          } else if (heights[sample] < top && share < 1) {
            heights[sample] += (top - heights[sample]) * (1 - share * share * (3 - 2 * share));
          }
        }
      }
    }
    const line = ([px, py]: WorldPoint, over: number): CarvedRibbon['lines'][number] => ({
      a: [Math.round((px + flow[0] * over - flow[1] * halfWidth) * 10) / 10, Math.round((py + flow[1] * over + flow[0] * halfWidth) * 10) / 10],
      b: [Math.round((px + flow[0] * over + flow[1] * halfWidth) * 10) / 10, Math.round((py + flow[1] * over - flow[0] * halfWidth) * 10) / 10],
    });

    if (!moveRibbons(ribbons, fall, step, flow, first + RIBBON_OVER, last) && isToShore) {
      ribbons.push({ name: `pool${ribbons.length + 1}`, kind: fall.kind, isFord: false, height: surfaces.lower, lines: [line(at(last), 0), line(at(last), shore + 22)] });
    }
    reachLip(standing, fall, step, flow, first + RIBBON_OVER);
    for (const [index, { upper: level, lip }] of tiers.entries()) {
      if (!index) {
        continue;
      }
      const before = tiers[index - 1].lip;
      ribbons.push({ name: `cascade${ribbons.length + 1}`, kind: fall.kind, isFord: false, height: level, lines: [line(before, RIBBON_OVER), line([(before[0] + lip[0]) / 2, (before[1] + lip[1]) / 2], 0), line(lip, RIBBON_OVER)] });
    }
    return { ...fall, flow, tiers };
  });
};

const getMiddle = ({ a, b }: CarvedRibbon['lines'][number]): WorldPoint => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

const moveRibbons = (ribbons: CarvedRibbon[], { surfaces }: CarvedFall, step: WorldPoint, flow: WorldPoint, lip: number, foot: number): boolean => {
  let hasFoot = false;

  for (const [surface, to, side] of [[surfaces.upper, lip, -1], [surfaces.lower, foot, 1]] as const) {
    const alongOf = ({ a, b }: CarvedRibbon['lines'][number]) => ((a[0] + b[0]) / 2 - step[0]) * flow[0] + ((a[1] + b[1]) / 2 - step[1]) * flow[1];
    const offOf = ({ a, b }: CarvedRibbon['lines'][number]) => Math.hypot((a[0] + b[0]) / 2 - step[0], (a[1] + b[1]) / 2 - step[1]);
    const ends = ribbons.flatMap((ribbon) => (Math.abs(ribbon.height - surface) < LEVEL_GAP && ribbon.lines.length >= 2 ? [0, ribbon.lines.length - 1].map((index) => ({ ribbon, index })) : []));
    const [end] = ends.filter(({ ribbon, index }) => offOf(ribbon.lines[index]) < RIBBON_NEAR).sort((one, other) => offOf(one.ribbon.lines[one.index]) - offOf(other.ribbon.lines[other.index]));

    if (!end) {
      continue;
    }
    hasFoot ||= side === 1;
    const isStart = end.index === 0;
    const lines = isStart ? [...end.ribbon.lines].reverse() : [...end.ribbon.lines];
    const line = lines.pop()!;

    while (lines.length > 1 && (alongOf(lines[lines.length - 1]) - to) * side <= 4 && offOf(lines[lines.length - 1]) < Math.abs(to) + RIBBON_NEAR) {
      lines.pop();
    }
    const shift = to - alongOf(line);
    const move = ([x, y]: WorldPoint): WorldPoint => [Math.round((x + flow[0] * shift) * 10) / 10, Math.round((y + flow[1] * shift) * 10) / 10];

    lines.push({ a: move(line.a), b: move(line.b) });
    end.ribbon.lines = isStart ? lines.reverse() : lines;
  }
  return hasFoot;
};

const reachLip = (standing: CarvedStandingWater[], { kind, surfaces, upper }: CarvedFall, step: WorldPoint, flow: WorldPoint, lip: number): void => {
  const alongOf = ([x, y]: WorldPoint) => (x - step[0]) * flow[0] + (y - step[1]) * flow[1];
  const offOf = ([x, y]: WorldPoint) => (y - step[1]) * flow[0] - (x - step[0]) * flow[1];
  const halfWidth = upper.halfWidth + BANK;

  for (const body of standing) {
    if (body.kind !== kind || Math.abs(body.height + 1 - surfaces.upper) > 0.5) {
      continue;
    }
    const isAcross = (point: WorldPoint) => Math.abs(offOf(point)) <= halfWidth + BANK && Math.abs(alongOf(point)) < Math.abs(lip) + RIBBON_NEAR;
    const cap = Math.min(lip, Math.max(...body.points.filter(isAcross).map(alongOf))) - CAP_DEPTH;

    body.points = body.points.map((point) => {
      if (!isAcross(point) || alongOf(point) < cap) {
        return point;
      }
      const off = Math.max(-halfWidth, Math.min(halfWidth, offOf(point)));

      return [Math.round((step[0] + flow[0] * lip - flow[1] * off) * 10) / 10, Math.round((step[1] + flow[1] * lip + flow[0] * off) * 10) / 10];
    });
  }
};
