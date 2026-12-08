import type { PlannedObject } from '../../../formats/map/mapBuilder';
import type { WorldPoint } from '../layoutAnchors';
import { createRandom, type Random } from '../noise';
import { WATER_BELOW_BANK } from './carveWater';
import { CIVILIAN_OWNER } from '../world/objectSets';
import type { PlanGrid } from '../plan/planGrid';
import type { TerraceWater } from '../plan/planWaterLayers';

const TEMPLATES = {
  foam: 'WaterRippleSpawn',
  footprints: 'Footprints',
  reeds: ['GladdenFieldsShrub02', 'GladdenFieldsShrub02', 'GladdenFieldsShrub01'],
  tufts: ['OptGrass09', 'OptGrass09', 'OptGrass01'],
  pebbles: ['RockGrey16', 'RockGrey05', 'RockGrey20', 'RockGrey19'],
  stones: ['RockGrey19', 'RockGrey05', 'RockGrey16', 'RockGrey17'],
  shoreStones: ['RockGrey02', 'RockGrey17', 'RockGrey16', 'RockGrey07'],
} as const;

const BOULDERS: readonly { template: string; height: number }[] = [
  { template: 'RockGrey08', height: 23 },
  { template: 'RockGrey13', height: 29 },
  { template: 'RockGrey01', height: 15 },
];

const BOULDER_DEPTH = 3;
const BOULDER_RISE = 5;
const BOULDER_SCALE = 1.6;

const FOOTPRINT_STEP = 30;
const FOOTPRINT_ROWS = 24;
const FOOTPRINT_BANK = 80;

const FORD_CLUMPS: [number, number] = [3, 5];
const FORD_PEBBLES: [number, number] = [4, 8];
const FORD_FOAMS: [number, number] = [2, 3];

const BEND_TURN = 0.55;
const BEND_REACH = 3;

const BEND_FOAMS = 1;

const STONE_GAP: [number, number] = [380, 650];
const GROUP_STONES: [number, number] = [2, 4];

const SHORE_GAP: [number, number] = [260, 480];

const BRIDGE_ROOM = 150;
const FORD_ROOM = 60;
const RAPIDS_REACH = 260;

const RAPIDS_SHARE = 0.45;

const LEAST_DEPTH = 0.6;
const MOST_BANK = 6;

export interface WaterDressingInput {
  grid: PlanGrid;
  water: TerraceWater;
  levels: readonly number[];
  heights: Float32Array;
  shores: readonly { points: readonly WorldPoint[]; surface: number }[];
  seed: number;
}

const pick = <T>(list: readonly T[], random: Random): T => list[random.nextUint32() % list.length];

const within = ([low, high]: readonly [number, number], share: number) => low + (high - low) * share;

export const dressWater = (input: WaterDressingInput): PlannedObject[] => {
  const { grid, water, levels, heights } = input;
  const random = createRandom(input.seed, 0xd7e5);
  const objects: PlannedObject[] = [];
  const groundAt = ([x, y]: WorldPoint) => {
    const [column, row] = grid.toSample(x, y);
    const c = Math.round(column);
    const r = Math.round(row);

    return c < 0 || r < 0 || c >= grid.width || r >= grid.height ? Infinity : heights[r * grid.width + c];
  };
  const place = (template: string, [x, y]: WorldPoint, angle = random.next() * Math.PI * 2, scale?: number, z?: number) =>
    objects.push({ template, x: Math.round(x), y: Math.round(y), angle, owner: CIVILIAN_OWNER, scale, ...(z === undefined ? {} : { z }) });
  const toSurface = (point: WorldPoint, body: number) => Math.round((body - groundAt(point)) * 10) / 10;
  const scaleOf = (range: [number, number]) => Math.round(within(range, random.next()) * 100) / 100;
  const isWet = (point: WorldPoint, body: number) => body - groundAt(point) >= LEAST_DEPTH;
  const isBank = (point: WorldPoint, body: number) => {
    const rise = groundAt(point) - body;

    return rise > 0 && rise < MOST_BANK;
  };
  const foam = (point: WorldPoint, flow: number, body: number) => place(TEMPLATES.foam, point, flow + Math.PI + (random.next() - 0.5) * 0.35, undefined, toSurface(point, body));
  const clump = (centre: WorldPoint, body: number, flow: number | undefined) => {
    const reeds = 2 + Math.floor(random.next() * 3);

    for (let at = 0; at < reeds + 2; at++) {
      const angle = random.next() * Math.PI * 2;
      const reach = at < reeds ? 14 : 20;
      const point: WorldPoint = [centre[0] + Math.cos(angle) * reach * random.next(), centre[1] + Math.sin(angle) * reach * random.next()];

      place(at < reeds ? pick(TEMPLATES.reeds, random) : pick(TEMPLATES.tufts, random), point, undefined, scaleOf([0.8, 1.2]));
    }
    if (flow !== undefined && isWet(centre, body)) {
      foam(centre, flow, body);
    }
  };

  const bridges = water.bridges.map((bridge) => bridge.point);
  const fordReach = water.fords.map((ford) => ({ point: ford.point, reach: ford.halfLength + FORD_ROOM }));
  const isClear = (point: WorldPoint) =>
    bridges.every((other) => Math.hypot(other[0] - point[0], other[1] - point[1]) > BRIDGE_ROOM) &&
    fordReach.every(({ point: other, reach }) => Math.hypot(other[0] - point[0], other[1] - point[1]) > reach);

  for (const ford of water.fords) {
    const course = water.courses[ford.course];
    const station = course?.stations[ford.station];

    if (!station) {
      continue;
    }
    const body = levels[water.layers[ford.course][ford.station]] - WATER_BELOW_BANK - 1;
    const across = station.normal;
    const along: [number, number] = [across[1], -across[0]];
    const flow = Math.atan2(along[1], along[0]);
    const at = (alongBy: number, acrossBy: number): WorldPoint => [
      ford.point[0] + along[0] * alongBy + across[0] * acrossBy,
      ford.point[1] + along[1] * alongBy + across[1] * acrossBy,
    ];
    const reach = station.halfWidth;

    for (let offset = -reach - FOOTPRINT_BANK; offset <= reach + FOOTPRINT_BANK; offset += FOOTPRINT_STEP) {
      for (const row of [-0.5, 0.5]) {
        place(TEMPLATES.footprints, at(row * FOOTPRINT_ROWS + (random.next() - 0.5) * 10, offset + (random.next() - 0.5) * 12), Math.atan2(across[1], across[0]) + (row < 0 ? 0 : Math.PI));
      }
    }
    let foams = Math.round(within(FORD_FOAMS, random.next()));
    const clumps = Math.round(within(FORD_CLUMPS, random.next()));

    for (let each = 0, tries = 0; each < clumps && tries < clumps * 6; tries++) {
      const side = random.next() < 0.5 ? -1 : 1;
      const point = at(side * (50 + random.next() * (ford.halfLength - 40)), (random.next() * 2 - 1) * reach * 0.95);

      if (isWet(point, body)) {
        clump(point, body, foams-- > 0 ? flow : undefined);
        each++;
      }
    }
    const pebbles = Math.round(within(FORD_PEBBLES, random.next()));

    for (let each = 0, tries = 0; each < pebbles && tries < pebbles * 6; tries++) {
      const side = random.next() < 0.5 ? -1 : 1;
      const point = at(side * (35 + random.next() * ford.halfLength * 0.9), (random.next() * 2 - 1) * reach);

      if (isWet(point, body)) {
        place(pick(TEMPLATES.pebbles, random), point, undefined, scaleOf([0.4, 0.7]));
        if (foams-- > 0) {
          foam([point[0] + Math.cos(flow) * 6, point[1] + Math.sin(flow) * 6], flow, body);
        }
        each++;
      }
    }
  }

  water.courses.forEach((course, index) => {
    const { stations } = course;
    const layers = water.layers[index];
    const bodyAt = (station: number) => levels[layers[station]] - WATER_BELOW_BANK - 1;
    const flowAt = (station: number) => {
      const a = stations[Math.max(0, station - 1)].point;
      const b = stations[Math.min(stations.length - 1, station + 1)].point;

      return Math.atan2(b[1] - a[1], b[0] - a[0]);
    };
    const isStream = course.kind === 'stream';
    const falls = new Set<number>();

    for (let station = 1; station < stations.length; station++) {
      if (layers[station] < layers[station - 1]) {
        falls.add(station);
      }
    }
    const isNearFall = (station: number, before: number, after: number) => [...falls].some((fall) => station >= fall - before && station <= fall + after);
    const isBend = (station: number) => {
      const turn = flowAt(Math.min(stations.length - 1, station + BEND_REACH)) - flowAt(Math.max(0, station - BEND_REACH));

      return Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) >= BEND_TURN;
    };
    const stones = (station: number, spread: number, foams: number) => {
      const { point, normal, halfWidth } = stations[station];
      const flow = flowAt(station);
      const offset = (random.next() * 2 - 1) * halfWidth * spread;
      const centre: WorldPoint = [point[0] + normal[0] * offset, point[1] + normal[1] * offset];
      const body = bodyAt(station);
      const count = Math.round(within(GROUP_STONES, random.next())) - (isStream ? 1 : 0);

      if (!isClear(centre) || !isWet(centre, body)) {
        return;
      }
      for (let each = 0, foamed = 0; each < count; each++) {
        const angle = random.next() * Math.PI * 2;
        const stone: WorldPoint = [centre[0] + Math.cos(angle) * random.next() * 22, centre[1] + Math.sin(angle) * random.next() * 22];

        if (isWet(stone, body)) {
          const depth = body - groundAt(stone);

          if (depth > BOULDER_DEPTH) {
            const boulder = pick(BOULDERS, random);
            const scale = (depth + BOULDER_RISE * (0.6 + random.next() * 0.8)) / boulder.height;

            if (scale > BOULDER_SCALE) {
              continue;
            }
            place(boulder.template, stone, undefined, Math.round(Math.max(0.5, scale) * 100) / 100);
          } else {
            place(pick(TEMPLATES.stones, random), stone, undefined, scaleOf(isStream ? [0.4, 0.65] : [0.5, 0.9]));
          }
          if (foamed++ < foams) {
            foam([stone[0] + Math.cos(flow) * 8, stone[1] + Math.sin(flow) * 8], flow, body);
          }
        }
      }
      if (random.next() < 0.15) {
        place(pick(TEMPLATES.tufts, random), [centre[0] + (random.next() - 0.5) * 20, centre[1] + (random.next() - 0.5) * 20], undefined, scaleOf([0.8, 1.1]));
      }
    };

    for (let along = within(STONE_GAP, random.next()) * 0.5; along < stations.length * 40; along += within(STONE_GAP, random.next()) * (isStream ? 0.8 : 1)) {
      const station = Math.round(along / 40);

      if (station > 0 && station < stations.length - 1 && !isNearFall(station, 3, 2)) {
        stones(station, isStream ? 0.4 : 0.75, isBend(station) ? BEND_FOAMS : 0);
      }
    }
    for (const fall of falls) {
      for (let station = fall + 3; station < Math.min(stations.length - 1, fall + 3 + RAPIDS_REACH / 40); station += 2) {
        if (random.next() < RAPIDS_SHARE) {
          stones(station, 0.8, 1);
        }
      }
    }
    const isOuterBank = (station: number, side: number) => {
      const turn = flowAt(Math.min(stations.length - 1, station + BEND_REACH)) - flowAt(Math.max(0, station - BEND_REACH));

      return Math.sign(Math.atan2(Math.sin(turn), Math.cos(turn))) === -side;
    };
    let side = random.next() < 0.5 ? -1 : 1;

    for (let along = within(SHORE_GAP, random.next()) * 0.5; along < stations.length * 40; along += within(SHORE_GAP, random.next())) {
      const station = Math.round(along / 40);

      if (station <= 0 || station >= stations.length - 1 || isNearFall(station, 2, 2)) {
        continue;
      }
      side = random.next() < 0.7 ? -side : side;
      const { point, normal, halfWidth } = stations[station];
      const body = bodyAt(station);
      const flow = flowAt(station);
      const edge = (inset: number): WorldPoint => [point[0] + normal[0] * side * (halfWidth - inset), point[1] + normal[1] * side * (halfWidth - inset)];
      const stone = [edge(-6), edge(0), edge(6)].find((each) => isClear(each) && Math.abs(groundAt(each) - body) < MOST_BANK);
      const reedsAt = [edge(16), edge(10), edge(22)].find((each) => isWet(each, body));
      const tuftAt = [edge(-22), edge(-30)].find((each) => isBank(each, body));

      if (!stone || !reedsAt) {
        continue;
      }
      place(pick(TEMPLATES.shoreStones, random), stone, undefined, scaleOf([0.6, 1]));
      clump(reedsAt, body, isBend(station) && isOuterBank(station, side) ? flow : undefined);
      if (tuftAt) {
        place(pick(TEMPLATES.tufts, random), tuftAt, undefined, scaleOf([0.8, 1.2]));
      }
    }
  });

  for (const { points, surface } of input.shores) {
    const body = surface;
    let carried = within(SHORE_GAP, random.next()) * 0.5;

    for (let at = 1; at < points.length; at++) {
      const [a, b] = [points[at - 1], points[at]];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);

      carried -= length;
      if (carried > 0 || !length) {
        continue;
      }
      carried = within(SHORE_GAP, random.next());
      const inward: [number, number] = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
      const edge = (inset: number): WorldPoint => [b[0] + inward[0] * inset, b[1] + inward[1] * inset];
      const stone = [edge(0), edge(-6), edge(6)].find((each) => isClear(each) && Math.abs(groundAt(each) - body) < MOST_BANK);
      const reedsAt = [edge(18), edge(12), edge(26)].find((each) => isWet(each, body));
      const tuftAt = [edge(-20), edge(-28)].find((each) => isBank(each, body));

      if (!stone || !reedsAt) {
        continue;
      }
      place(pick(TEMPLATES.shoreStones, random), stone, undefined, scaleOf([0.6, 1]));
      clump(reedsAt, body, undefined);
      if (tuftAt) {
        place(pick(TEMPLATES.tufts, random), tuftAt, undefined, scaleOf([0.8, 1.2]));
      }
    }
  }
  return objects;
};
