import { CELL_SIZE } from '../../../formats/map/mapGround';
import type { WorldPoint } from '../layoutAnchors';
import { createRandom, getFractalNoise, smoothstep } from '../noise';
import { BANK_WIDTH } from '../plan/planLayoutGraph';
import { measureChamfer, type PlanGrid } from '../plan/planGrid';
import { forEachInWater, type TerraceWater } from '../plan/planWaterLayers';
import type { MapPlan } from '../plan/planMap';
import { forEachInDisc, forEachInRamp } from '../plan/planTerraces';

const HILL_RISE: readonly [number, number] = [18, 42];
const VALE_FALL: readonly [number, number] = [9, 18];

const LOBE_REACH: readonly [number, number] = [260, 540];
const LOBES: readonly [number, number] = [2, 5];

const LOBE_STEP: readonly [number, number] = [0.45, 0.8];
const LOBE_TURN = 0.9;

const SIDES: readonly [number, number] = [0.6, 1];

const STEEPEST = 0.3;

const WEAR = 0.38;
const WEAR_SCALE = 0.8;

const CELLS_EACH = 15_000;
const MOST_SWELLS = 10;

const HILL_SHARE = 0.66;

const ROOM_FADE = 240;
const ROOM_KEPT = 25;

const LEAST_ROOM = 170;
const SITE_ROOM = 230;
const SITE_FLAT = 110;

const START_GAP = 560;
const SWELL_GAP = 720;

const SPOTS = 16;
const ROUNDS = 60;

export interface Swell {
  lobes: { centre: WorldPoint; reach: number }[];
  rise: number;
}

const measureRoom = ({ grid, terraces, routes, water, graph, crossings }: MapPlan, layers: Uint8Array): Float32Array => {
  const { width, height } = grid;
  const taken = new Uint8Array(width * height);
  const lakes = new Set([...water.lakes.flatMap((lake) => lake.regions), ...water.seas]);

  for (let at = 0; at < taken.length; at++) {
    const isRim = (at % width < width - 1 && layers[at + 1] !== layers[at]) || (at + width < taken.length && layers[at + width] !== layers[at]);

    taken[at] = terraces.merged[at] || terraces.wild[at] || isRim || lakes.has(graph.labels[at]) ? 1 : 0;
  }
  for (const ramp of routes.ramps) {
    forEachInRamp(grid, ramp, 20, (at) => (taken[at] = 1));
  }
  for (const { point, halfWidth } of water.courses.flatMap(({ stations }) => stations)) {
    forEachInDisc(grid, point, halfWidth + BANK_WIDTH + 40, (at) => (taken[at] = 1));
  }
  for (const { centre, radius } of [...water.pools, ...crossings.ponds]) {
    forEachInDisc(grid, centre, radius * 1.3 + BANK_WIDTH, (at) => (taken[at] = 1));
  }
  return measureChamfer(taken, width, height, 1).map((distance) => distance * CELL_SIZE);
};

const WATER_FADE = 230;

export const fadeSwells = (grid: PlanGrid, water: TerraceWater, heights: Float32Array, raised: Float32Array): void =>
  forEachInWater(grid, water, WATER_FADE, (at, distance) => {
    const left = raised[at] * smoothstep(0, WATER_FADE, distance);

    heights[at] += left - raised[at];
    raised[at] = left;
  });

export interface RaisedSwells {
  swells: Swell[];
  raised: Float32Array;
}

export const raiseSwells = (plan: MapPlan, heights: Float32Array, layers: Uint8Array, seed: number): RaisedSwells => {
  const { grid, anchors, roles, rules, sites } = plan;
  const { width, height } = grid;
  const random = createRandom(seed, 0x5e11);
  const within = ([low, high]: readonly [number, number]) => low + (high - low) * random.next();
  const room = measureRoom(plan, layers);
  const roomAt = (point: WorldPoint) => {
    const [column, row] = grid.toSample(...point).map(Math.round);

    return column >= 0 && row >= 0 && column < width && row < height ? room[row * width + column] : 0;
  };
  const swells: Swell[] = [];
  const middles: WorldPoint[] = [];
  const wanted = Math.min(MOST_SWELLS, Math.max(1, Math.round(((width - 2 * grid.border) * (height - 2 * grid.border)) / CELLS_EACH)));
  const isFree = (point: WorldPoint, least: number) =>
    anchors.getImages(...point).every(
      (image, at, images) =>
        roomAt(image) >= least &&
        roles.starts.every(([x, y]) => Math.hypot(x - image[0], y - image[1]) > rules.castleRadius + START_GAP) &&
        [...middles, ...images.slice(0, at)].every(([x, y]) => Math.hypot(x - image[0], y - image[1]) > SWELL_GAP),
    );
  const settle = (middle: WorldPoint, isHill: boolean) => {
    const heading = random.next() * Math.PI * 2;
    const own = [{ centre: middle, reach: within(LOBE_REACH) }];
    const count = Math.round(within(LOBES));

    for (const hand of [0, Math.PI]) {
      let turn = heading + hand;
      let last = own[0];

      while (own.length < (hand ? count : 1 + Math.ceil((count - 1) / 2))) {
        const step = within(LOBE_STEP) * last.reach;

        turn += (random.next() - 0.5) * 2 * LOBE_TURN;
        last = { centre: [last.centre[0] + Math.cos(turn) * step, last.centre[1] + Math.sin(turn) * step], reach: within(LOBE_REACH) * 0.85 };
        own.push(last);
      }
    }
    const rise = isHill ? within(HILL_RISE) : -within(VALE_FALL);

    anchors.getImages(...middle).forEach((image, at) => {
      middles.push(image);
      swells.push({ lobes: own.map(({ centre, reach }) => ({ centre: anchors.getImages(...centre)[at] ?? centre, reach })), rise });
    });
  };

  for (const { point } of sites) {
    if (swells.length < wanted / 2 && anchors.isCanonical(...point) && random.next() < 0.55 && isFree(point, SITE_ROOM)) {
      settle(point, true);
    }
  }
  for (let round = 0; round < ROUNDS && swells.length < wanted; round++) {
    const spots = Array.from({ length: SPOTS }, (): WorldPoint => [random.next() * anchors.size[0], random.next() * anchors.size[1]]).filter((point) => anchors.isCanonical(...point) && isFree(point, LEAST_ROOM));

    if (spots.length) {
      settle(spots.reduce((best, point) => (roomAt(point) > roomAt(best) ? point : best)), random.next() < HILL_SHARE);
    }
  }
  const raised = new Float32Array(heights.length);

  for (const swell of swells) {
    const share = new Float32Array(heights.length);

    for (const { centre, reach } of swell.lobes) {
      forEachInDisc(grid, centre, reach * (1 + WEAR), (at, distance) => {
        const [x, y] = grid.toWorld(at % width, Math.floor(at / width));
        const wear = (getFractalNoise(x, y, reach * WEAR_SCALE, seed ^ 0x5e12, 3) - 0.5) * 2 * WEAR;

        share[at] = 1 - (1 - share[at]) * (1 - Math.max(0, Math.min(1, 1 + wear - distance / reach)));
      });
    }
    const { reach } = swell.lobes[0];

    for (let at = 0; at < share.length; at++) {
      if (share[at] > 0) {
        const [x, y] = grid.toWorld(at % width, Math.floor(at / width));
        const side = Math.max(SIDES[0] + (SIDES[1] - SIDES[0]) * getFractalNoise(x, y, 380, seed ^ 0x5e13, 2), (Math.abs(swell.rise) * 1.5) / STEEPEST / reach);

        raised[at] += swell.rise * smoothstep(0, Math.min(1, side), share[at]) * smoothstep(ROOM_KEPT, ROOM_KEPT + ROOM_FADE, room[at]);
      }
    }
  }
  for (const { point } of sites) {
    const [column, row] = grid.toSample(...point).map(Math.round);
    const own = raised[row * width + column] ?? 0;

    forEachInDisc(grid, point, SITE_FLAT * 2.2, (at, distance) => (raised[at] = (own + (raised[at] - own) * smoothstep(SITE_FLAT, SITE_FLAT * 2.2, distance)) * smoothstep(0, ROOM_KEPT * 2, room[at])));
  }
  raised.forEach((value, at) => (heights[at] += value));
  return { swells, raised };
};
