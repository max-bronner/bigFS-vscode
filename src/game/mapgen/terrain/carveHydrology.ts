import { CELL_SIZE } from '../../../formats/map/mapGround';
import { getSegmentDistance } from '../../../core/getSegmentDistance';
import { toPlainAnchors, type WorldPoint } from '../layoutAnchors';
import { getFractalNoise, getValueNoise, hashPoint, smoothstep } from '../noise';
import { layBars } from './layBars';
import { raiseIsles, raiseLakeIsles } from './raiseIsles';
import { layShoreWaves, measureShoreField, outlineShores } from '../waterBodies';
import { carveWater, placeSeaSounds, WATER_BELOW_BANK, type CarvedWater } from './carveWater';
import { forEachInBridge, placeBridges, shapeBridgeBanks } from '../plan/planBridges';
import { forEachInDisc } from '../plan/planTerraces';
import { BANK_WIDTH } from '../plan/planLayoutGraph';
import type { LayoutGraph } from '../plan/planLayoutGraph';
import { blurField, measureChamfer, measureSignedDistance } from '../plan/planGrid';
import type { TerracePlan } from '../plan/planTerraces';
import type { PlanGrid } from '../plan/planGrid';
import type { WaterCourse } from '../plan/planWaterCourses';
import { forEachInWater, type TerraceWater } from '../plan/planWaterLayers';
import type { TerrainPlanSettings } from './terrainPlanSettings';
import { dressWater } from './dressWater';
import { dressFalls, type ShapedFall } from './dressFalls';
import { shapeFalls } from './shapeFalls';
import { RIM_STYLES, type RimStyle } from '../archetypes/archetypeTypes';
import { fillPolygon } from './outlineStandingWater';
import { floodSea } from './floodSea';
import { floodBasin, keepBodies } from './shapeLakes';
import type { StreamPlan } from './flowStreams';
import { shapeValleys } from './shapeValleys';
import type { MapPlan } from '../plan/planMap';
import { toLevel } from '../plan/planWater';
import { pickRiverNature, type RiverNature } from '../plan/riverNature';
import { fadeSwells } from './raiseSwells';
import { openDales, sinkWater } from './riverBeds';

const SHORE_INSET = 60;

const FLOODED_SHARE = 0.62;
const MOST_ALLOWED_SHARE = 0.68;

const BAY_DEPTH = 1.3;
const BAY_SCALE = 0.7;
const COVE_DEPTH = 0.4;
const COVE_SCALE = 0.35;

const EDGE_REACH = 0.4;

const LEAST_BODY = 100;
const LEAST_BODY_SHARE = 0.2;

export const SHALLOW_DEPTH = 3.5;

const LAKE_BLUR = 9;

const LAKE_DEPTH = 13;
const EDGE_DEPTH = 1.5;
const LAKE_SHELF = 0.25;

const LAKE_BANK = 60;

const BANK_EASE = 90;

const LEVEL_TOLERANCE = 20;

const INTO_LAKE = 2;

const SEA_DEPTH = 20;
const SEA_SHELF = 0.12;

const BEACH_WIDTH = 190;
const BEACH_RISE = 12;
const BEACH_RUN = 4.2;

const CLIFF_LEANS: [number, number] = [0.12, 0.3];
const LEAN_SCALE = 330;
const LEAST_RUN = 11;
const CLIFF_WANDER = 26;
const CLIFF_WANDER_SCALE = 130;
const BUTTRESS_WANDER = 22;
const BUTTRESS_SCALE = 80;
const GULLY_DEPTH = 15;
const GULLY_WIDTH = 0.32;
const GULLY_SCALE = 170;
const LEDGE_HEIGHTS: [number, number] = [0.3, 0.7];
const LEDGE_FROM = 0.6;
const LEDGE_WIDTH = 330;
const LEDGE_SCALE = 150;
const MOST_LEDGE = 38;
const CLIFF_FOOT_DEPTH = 3;
const CLIFF_SHELF = 0.22;
const COVES: [number, number] = [2, 4];
const COVE_SPACING = 2100;
const COVE_WIDTHS: [number, number] = [110, 230];
const COVE_FADE = 190;

const BRIDGE_LANDING = 70;

const MOUTH_BLUR = 5;
const MOUTH_REACH = 34;
const MOUTH_WEAR = 5;
const MOUTH_WEAR_SCALE = 210;

const ISLE_CLEARANCE = 260;

const CHANNEL_FADE = 260;
const CHANNEL_BLUR = 6;

const PLAIN_RISE: [number, number] = [2, 15];
const PLAIN_SCALE = 240;
const PLAIN_EDGE = 9;

const isInMarsh = (lakes: TerraceWater['lakes'], [x, y]: WorldPoint): boolean => lakes.some((lake) => lake.isMarsh && Math.hypot(lake.centre[0] - x, lake.centre[1] - y) < lake.radius * 1.6);

export interface CarvedHydrology {
  water: CarvedWater;
  terraceWater: TerraceWater;
  falls: ShapedFall[];
  decks: Uint8Array;
  lakeWet: Uint8Array;
  seaWet: Uint8Array;
  nature?: RiverNature;
}

export interface RegionLakes {
  wet: Uint8Array;
  levels: Int8Array;
}

export const shapeRegionLakes = (plan: MapPlan, seed: number): RegionLakes => {
  const { grid, water, terraces, graph } = plan;
  const { width, height } = grid;
  const lakeWet = new Uint8Array(width * height);
  const lakeLevel = new Int8Array(width * height).fill(-1);

  if (water.lakes.length) {
    const levelOf = new Map(water.lakes.flatMap((lake) => lake.regions.map((region) => [region, lake.level] as const)));
    const inside = Uint8Array.from(graph.labels, (label, at) => (levelOf.has(label) && !terraces.merged[at] && !terraces.wild[at] ? 1 : 0));
    const fromEdge = blurField(measureChamfer(inside, width, height, 0), width, height, LAKE_BLUR);

    for (const lake of water.lakes) {
      const regions = new Set(lake.regions);
      const own = Uint8Array.from(graph.labels, (label, at) => (inside[at] && regions.has(label) ? 1 : 0));
      const allowed = Uint8Array.from(own, (value, at) => (value && fromEdge[at] * CELL_SIZE >= SHORE_INSET ? 1 : 0));
      const area = own.reduce((sum, value) => sum + value, 0);
      const room = allowed.reduce((sum, value) => sum + value, 0);
      const radius = Math.sqrt(room / Math.PI) * CELL_SIZE;
      const basin = Float32Array.from(fromEdge, (distance, at) => {
        if (!allowed[at]) {
          return 0;
        }
        const [x, y] = grid.toWorld(at % width, Math.floor(at / width));

        return (
          Math.min(distance * CELL_SIZE, radius * EDGE_REACH) +
          (getFractalNoise(x, y, radius * BAY_SCALE, seed ^ 0x1a5e, 2) - 0.5) * 2 * BAY_DEPTH * radius +
          (getValueNoise(x, y, radius * COVE_SCALE, seed ^ 0x2c07) - 0.5) * 2 * COVE_DEPTH * radius
        );
      });
      const wet = keepBodies(floodBasin(basin, allowed, Math.min(area * FLOODED_SHARE, room * MOST_ALLOWED_SHARE)), width, height, LEAST_BODY, LEAST_BODY_SHARE);

      wet.forEach((value, at) => {
        if (value) {
          lakeWet[at] = 1;
          lakeLevel[at] = lake.level;
        }
      });
    }
  }
  return { wet: lakeWet, levels: lakeLevel };
};

export interface HydrologyOptions {
  regionLakes?: RegionLakes;
  rimStyles?: Uint8Array;
  raised?: Float32Array;
}

const RAGGED_RIMS = new Set((['brokenCliff', 'steppedTerraces'] satisfies RimStyle[]).map((style) => RIM_STYLES.indexOf(style) + 1));

const MOUTH_SPIT = 12;
const MOUTH_EASE = 24;

const openMouths = (grid: PlanGrid, water: TerraceWater, lakeWet: Uint8Array, lakeLevel: Int8Array): Uint8Array => {
  const { width, height } = grid;
  const channels = new Uint8Array(lakeWet.length);

  for (const level of new Set(lakeLevel.filter((each) => each >= 0))) {
    const lake = Uint8Array.from(lakeLevel, (each) => (each === level ? 1 : 0));
    const channel = new Uint8Array(lake.length);

    water.courses.forEach((course, index) => {
      course.stations.forEach(({ point, halfWidth }, at) => {
        if (course.kind === 'river' && water.layers[index][at] === level) {
          forEachInDisc(grid, point, halfWidth, (sample) => (channel[sample] = 1));
        }
      });
    });
    if (!channel.some(Boolean)) {
      continue;
    }
    const joined = Uint8Array.from(lake, (value, at) => value | channel[at]);
    const toWater = measureChamfer(joined, width, height, 1);
    const grown = Uint8Array.from(toWater, (distance) => (distance <= MOUTH_SPIT ? 1 : 0));
    const fromLand = measureChamfer(grown, width, height, 0);
    const toLake = measureChamfer(lake, width, height, 1);
    const toChannel = measureChamfer(channel, width, height, 1);

    for (let at = 0; at < lake.length; at++) {
      channels[at] |= channel[at];
      if (!joined[at] && fromLand[at] > MOUTH_SPIT && toLake[at] <= MOUTH_SPIT * 2 && toChannel[at] <= MOUTH_SPIT * 2) {
        lakeWet[at] = 1;
        lakeLevel[at] = level;
      }
    }
  }
  return channels;
};

export const carveHydrology = (plan: MapPlan, heights: Float32Array, streams: StreamPlan, seed: number, options: HydrologyOptions = {}): CarvedHydrology => {
  const { grid, water, crossings, terraces, anchors } = plan;
  const { width, height } = grid;
  const count = width * height;
  const { wet: lakeWet, levels: lakeLevel } = options.regionLakes ?? shapeRegionLakes(plan, seed);

  const rivers: WaterCourse[] = water.courses.map((course) => {
    if (!course.endsInLake) {
      return course;
    }
    const entered = course.stations.findIndex(({ point }) => {
      const [column, row] = grid.toSample(...point);

      return lakeWet[Math.round(row) * width + Math.round(column)] === 1 || water.pools.some((pool) => Math.hypot(point[0] - pool.centre[0], point[1] - pool.centre[1]) < pool.radius * 0.75);
    });

    return entered < 0 ? course : { ...course, stations: course.stations.slice(0, Math.min(course.stations.length, entered + INTO_LAKE)) };
  });
  const terraceWater: TerraceWater = {
    courses: [...rivers, ...streams.streams],
    layers: [...water.courseLevels.map((levels, at) => levels.slice(0, rivers[at].stations.length)), ...streams.levels],
    lakes: [...water.pools, ...crossings.ponds, ...streams.ponds],
    fords: crossings.fords.filter((ford) => ford.station < rivers[ford.course].stations.length - 1),
    bridges: crossings.bridges.filter((bridge) => bridge.station < rivers[bridge.course].stations.length - 1),
  };
  if (options.raised) {
    fadeSwells(grid, terraceWater, heights, options.raised);
  }
  const channels = water.lakes.length ? openMouths(grid, terraceWater, lakeWet, lakeLevel) : undefined;
  const nature = pickRiverNature(rivers[0]?.form ?? 'winding', plan.settings.layerStep, terraceWater.bridges.length > 0, seed);
  const sunk = rivers.length ? sinkWater(plan, terraceWater, nature, seed) : undefined;

  terraceWater.sunk = sunk?.levels;
  const carved = carveWater(
    { anchors: toPlainAnchors(anchors) } as unknown as LayoutGraph,
    { seed, water: 'none' } as unknown as TerrainPlanSettings,
    grid,
    { water: terraceWater, layerHeights: water.levels } as unknown as TerracePlan,
    new Uint8Array(count),
    heights,
    { fordDepth: SHALLOW_DEPTH, streamDepth: SHALLOW_DEPTH, nature, sunk, seaLayer: water.seas.length ? toLevel(0) - 1 : undefined },
  );

  if (water.lakes.length) {
    const toShore = measureChamfer(Uint8Array.from(lakeWet, (value, at) => value | (channels?.[at] ?? 0)), width, height, 0);
    const toWater = measureChamfer(lakeWet, width, height, 1);

    for (let at = 0; at < count; at++) {
      const level = lakeLevel[at];

      if (level >= 0) {
        const surface = water.levels[level] - WATER_BELOW_BANK;

        heights[at] = surface - Math.min(LAKE_DEPTH, EDGE_DEPTH + toShore[at] * CELL_SIZE * LAKE_SHELF);
      } else if (channels?.[at] && toWater[at] < MOUTH_EASE) {
        const lakeBed = water.levels[water.lakes[0].level] - WATER_BELOW_BANK - Math.min(LAKE_DEPTH, EDGE_DEPTH + toShore[at] * CELL_SIZE * LAKE_SHELF);

        heights[at] += (Math.min(heights[at], lakeBed) - heights[at]) * (1 - smoothstep(0, MOUTH_EASE, toWater[at]));
      } else if (toWater[at] * CELL_SIZE < LAKE_BANK && !terraces.wild[at] && Math.abs(heights[at] - water.levels[water.lakes[0].level]) <= LEVEL_TOLERANCE) {
        const surface = water.levels[water.lakes[0].level] - WATER_BELOW_BANK;
        const ease = smoothstep(0, LAKE_BANK, toWater[at] * CELL_SIZE);

        heights[at] = surface - EDGE_DEPTH + (heights[at] - surface + EDGE_DEPTH) * ease;
      }
    }
    for (const level of new Set(water.lakes.map((lake) => lake.level))) {
      const surface = water.levels[level] - WATER_BELOW_BANK;
      const own = Uint8Array.from(lakeLevel, (each) => (each === level ? 1 : 0));

      for (const points of outlineShores(measureShoreField(own, width, height), grid)) {
        carved.standing.push({ kind: 'lake', height: surface, points });
        carved.shores.push(...layShoreWaves([...points].reverse(), anchors.size));
      }
    }
    if (carved.mainKind === 'none') {
      carved.mainKind = 'lake';
    }
  }

  raiseLakeIsles(grid, terraceWater.lakes, water.levels, heights, seed);
  const seaWet = carveSea(plan, heights, carved, terraceWater, seed);

  shapeBridgeBanks(heights, grid, terraceWater.bridges, water.levels);
  const decks = new Uint8Array(count);

  for (const bridge of terraceWater.bridges) {
    forEachInBridge(grid, bridge, bridge.model.rampEnd, bridge.model.halfWidth - 10, (at) => (decks[at] = 1));
  }
  carved.objects.push(
    ...placeBridges(terraceWater.bridges, water.levels, (point: WorldPoint) => {
      const [column, row] = grid.toSample(...point);

      return heights[Math.round(row) * width + Math.round(column)];
    }),
  );
  const still = Uint8Array.from(lakeWet, (value, at) => value | (carved.still?.[at] ?? 0));

  shapeValleys(plan, heights, terraceWater, seed, seaWet, still);
  easeBanks(plan, heights, terraceWater, seaWet, still);
  if (sunk) {
    openDales(plan, heights, terraceWater, sunk, seaWet, seed);
  }
  layBars(grid, terraceWater, water.levels, heights, seed, water.tidal);
  const { rimStyles } = options;

  const isRagged = (point: WorldPoint) => {
    const [column, row] = grid.toSample(...point);

    return !!rimStyles && [-3, 0, 3].some((dy) => [-3, 0, 3].some((dx) => RAGGED_RIMS.has(rimStyles[Math.round(row + dy) * width + Math.round(column + dx)] ?? 0)));
  };
  const falls = shapeFalls({
    grid,
    heights,
    falls: carved.falls,
    ribbons: carved.ribbons,
    standing: carved.standing,
    isRagged,
    isOpenWater: (point) => {
      const [column, row] = grid.toSample(...point).map(Math.round);
      const at = row * width + column;

      return column >= 0 && row >= 0 && column < width && row < height && (seaWet[at] === 1 || lakeWet[at] === 1);
    },
    seed,
  });

  carved.objects.push(...dressFalls({ grid, heights, falls, isRagged, seed }));
  carved.objects.push(
    ...dressWater({
      grid,
      water: terraceWater,
      levels: water.levels,
      heights,
      shores: carved.standing.filter((body) => body.kind === 'lake').map((body) => ({ points: body.points, surface: body.height, isMarsh: isInMarsh(terraceWater.lakes, body.points[0]) })),
      springs: streams.springs,
      seed,
    }),
  );
  carved.hasWaterGroups = true;
  return { water: carved, terraceWater, falls, decks, lakeWet, seaWet, nature: rivers.length ? nature : undefined };
};

const carveSea = (plan: MapPlan, heights: Float32Array, carved: CarvedWater, courses: TerraceWater, seed: number): Uint8Array => {
  const { grid, water, graph, terraces, anchors } = plan;
  const { width, height } = grid;
  const count = width * height;

  if (!water.seas.length) {
    return new Uint8Array(count);
  }
  const seas = new Set(water.seas);
  const wet = floodSea(plan, seed);
  courses.courses.forEach((course, index) =>
    course.stations.forEach(({ point, halfWidth }, at) => {
      if (courses.layers[index][at] === toLevel(0) - 1) {
        forEachInDisc(grid, point, halfWidth + BANK_WIDTH, (sample) => (wet[sample] = seas.has(graph.labels[sample]) ? 1 : wet[sample]));
      }
    }),
  );
  const open = keepOpenWater(wet, width, height, LEAST_BODY);
  const surface = water.levels[toLevel(0) - 1] - WATER_BELOW_BANK;
  const lowest = water.levels[toLevel(0)];
  const tidal = markTidalWater(plan, open);
  const kept = roundMouths(plan, open, tidal, seed);
  const toShore = measureChamfer(kept, width, height, 0);
  const low = Uint8Array.from(kept, (value, at) => value | tidal.under[at]);

  courses.bridges.forEach((bridge) => {
    if (bridge.layer === toLevel(0) - 1) {
      forEachInBridge(grid, bridge, bridge.model.rampEnd + BRIDGE_LANDING, BRIDGE_LANDING, (at) => (low[at] = 1));
    }
  });
  const toSea = measureChamfer(low, width, height, 1);
  const plain = shapePlains(plan);
  const beachWidth = Math.max(BEACH_WIDTH, (lowest - surface) * BEACH_RUN);
  const cliffs = plan.settings.coast === 'cliffs' ? shareCliffs(plan, kept, tidal.under, beachWidth, seed) : undefined;
  const isRiver = tidal.under;
  const isChannel = new Uint8Array(count);

  forEachInWater(grid, courses, 0, (at, _, level) => (isChannel[at] = level > toLevel(0) - 1 ? 1 : 0));

  for (let at = 0; at < count; at++) {
    if (isRiver[at]) {
      continue;
    }
    if (kept[at]) {
      const cliff = cliffs?.[at] ?? 0;
      const foot = EDGE_DEPTH + (CLIFF_FOOT_DEPTH - EDGE_DEPTH) * cliff;

      heights[at] = Math.min(heights[at], surface - Math.min(SEA_DEPTH, foot + toShore[at] * CELL_SIZE * (SEA_SHELF + (CLIFF_SHELF - SEA_SHELF) * cliff)));
      continue;
    }
    const distance = toSea[at] * CELL_SIZE;

    if (distance >= beachWidth || terraces.wild[at] || (isChannel[at] && !(cliffs?.[at] ?? 0)) || heights[at] <= surface - EDGE_DEPTH) {
      continue;
    }
    const isLow = heights[at] < lowest + BEACH_RISE;
    const rise = heights[at] - surface + EDGE_DEPTH;
    const beach = isLow ? smoothstep(0, beachWidth, distance) : 1;
    let ease = beach;

    if (cliffs && cliffs[at] > 0) {
      ease = beach + (climbCliff(distance, grid.toWorld(at % width, Math.floor(at / width)), rise, beachWidth, seed) - beach) * cliffs[at];
    }
    heights[at] = surface - EDGE_DEPTH + rise * ease;
  }
  if (plan.water.deltas.length) {
    for (let at = 0; at < count; at++) {
      if (plain[at] > 0 && !kept[at] && !tidal.under[at] && !terraces.wild[at]) {
        const [x, y] = grid.toWorld(at % width, Math.floor(at / width));
        const low = surface + PLAIN_RISE[0] + (PLAIN_RISE[1] - PLAIN_RISE[0]) * getFractalNoise(x, y, PLAIN_SCALE, seed ^ 0xde17a, 2);

        heights[at] += (Math.min(heights[at], low) - heights[at]) * plain[at];
      }
    }
  }
  fadeChannels(plan, heights, kept, open, tidal, toShore, surface, courses);
  const isleRoom = Float32Array.from(toShore);

  courses.courses.forEach(({ stations }) => stations.forEach(({ point, halfWidth }) => forEachInDisc(grid, point, halfWidth + ISLE_CLEARANCE, (at) => (isleRoom[at] = 0))));
  raiseIsles(heights, grid, kept, isleRoom, surface, seed, lowest - surface, plan.settings.sea === 'wide');
  liftTidalRibbons(plan, carved, surface);
  for (const points of outlineShores(measureShoreField(kept, width, height), grid)) {
    carved.standing.push({ kind: 'sea', height: surface, points });
  }
  const dry = Uint8Array.from(open, (value, at) => (value && kept[at] ? 0 : 1));

  for (const points of outlineShores(measureShoreField(dry, width, height), grid)) {
    carved.shores.push(...layShoreWaves(points, anchors.size));
  }
  placeSeaSounds(carved.shores, carved.objects);
  carved.mainKind = 'sea';
  const isAtSea = ({ a, b }: { a: WorldPoint; b: WorldPoint }) => {
    const [column, row] = grid.toSample((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);

    return open[Math.min(height - 1, Math.max(0, Math.round(row))) * width + Math.min(width - 1, Math.max(0, Math.round(column)))] === 1;
  };

  for (const ribbon of carved.ribbons.filter(({ height: level }) => Math.abs(level - surface) < 2)) {
    const mouth = ribbon.lines.findIndex(isAtSea);

    ribbon.lines = mouth < 0 ? ribbon.lines : ribbon.kind === 'river' && mouth === 0 ? [] : ribbon.lines.slice(0, Math.max(2, mouth + 1));
  }
  carved.ribbons = carved.ribbons.filter(({ lines }) => lines.length >= 2);
  return kept;
};

const climbCliff = (distance: number, [x, y]: WorldPoint, rise: number, most: number, seed: number): number => {
  const bay = Math.max(0, getFractalNoise(x, y, CLIFF_WANDER_SCALE, seed ^ 0xc11f, 2) - 0.45) * 2 * CLIFF_WANDER;
  const buttress = getFractalNoise(x, y, BUTTRESS_SCALE, seed ^ 0xbb01, 2) * BUTTRESS_WANDER;
  const line = 1 - Math.abs(2 * getValueNoise(x, y, GULLY_SCALE, seed ^ 0x6011) - 1);
  const gully = smoothstep(1 - GULLY_WIDTH, 1, line) * GULLY_DEPTH;
  const foot = Math.max(0, distance - Math.min(bay + buttress + gully, most * 0.3));
  const lean = smoothstep(0.25, 0.75, getFractalNoise(x, y, LEAN_SCALE, seed ^ 0xb20, 2));
  const run = Math.min(most * 0.45, Math.max(LEAST_RUN, rise * (CLIFF_LEANS[0] + (CLIFF_LEANS[1] - CLIFF_LEANS[0]) * lean)));
  const lower = run * (LEDGE_HEIGHTS[0] + (LEDGE_HEIGHTS[1] - LEDGE_HEIGHTS[0]) * getValueNoise(x, y, LEDGE_SCALE, seed ^ 0x1ed6));
  const ledge = Math.min(MOST_LEDGE, Math.max(0, getFractalNoise(x, y, LEDGE_SCALE, seed ^ 0x1ed9, 2) - LEDGE_FROM) * LEDGE_WIDTH);
  const climbed = Math.min(1, (Math.min(foot, lower) + Math.max(0, foot - lower - ledge)) / run);

  return (climbed * 0.65 + smoothstep(0, 1, climbed) * 0.35) * 0.95 + 0.05 * smoothstep(0, 1, distance / (most * 0.9));
};

interface TidalWater {
  under: Uint8Array;
  sea: Uint8Array;
}

const markTidalWater = ({ grid, water }: MapPlan, seaWet: Uint8Array): TidalWater => {
  const under = new Uint8Array(seaWet.length);
  const sea = new Uint8Array(seaWet.length);

  water.tidal.forEach((from, course) => {
    const { stations } = water.courses[course];

    stations.slice(1).forEach(({ point, halfWidth }, index) => {
      const before = stations[index];

      if (water.courseLevels[course][index + 1] !== toLevel(0) - 1 || water.courseLevels[course][index] !== toLevel(0) - 1) {
        return;
      }
      for (const share of [0, 0.5]) {
        const middle: WorldPoint = [before.point[0] + (point[0] - before.point[0]) * share, before.point[1] + (point[1] - before.point[1]) * share];

        forEachInDisc(grid, middle, before.halfWidth + (halfWidth - before.halfWidth) * share, (at) => {
          if (!seaWet[at]) {
            under[at] = 1;
            sea[at] = index >= from ? 1 : sea[at];
          }
        });
      }
    });
  });
  return { under, sea };
};

const roundMouths = ({ grid }: MapPlan, open: Uint8Array, tidal: TidalWater, seed: number): Uint8Array => {
  if (!tidal.sea.some((value) => value)) {
    return Uint8Array.from(open);
  }
  const { width, height } = grid;
  const joined = Uint8Array.from(open, (value, at) => value | tidal.under[at]);
  const field = measureSignedDistance(joined, width, height);

  field.forEach((distance, at) => {
    const [x, y] = grid.toWorld(at % width, Math.floor(at / width));

    field[at] = Math.max(-MOUTH_BLUR * 2, Math.min(MOUTH_BLUR * 2, distance)) + (getFractalNoise(x, y, MOUTH_WEAR_SCALE, seed ^ 0x3017, 3) - 0.5) * 2 * MOUTH_WEAR;
  });
  const round = blurField(field, width, height, MOUTH_BLUR);
  const toTidal = measureChamfer(tidal.sea, width, height, 1);

  return Uint8Array.from(open, (value, at) => {
    if (tidal.under[at]) {
      return tidal.sea[at];
    }
    return toTidal[at] <= MOUTH_REACH ? (round[at] > 0 ? 1 : 0) : value;
  });
};

const fadeChannels = ({ grid }: MapPlan, heights: Float32Array, kept: Uint8Array, open: Uint8Array, tidal: TidalWater, toShore: Float32Array, surface: number, courses: TerraceWater): void => {
  if (!tidal.sea.some((value) => value)) {
    return;
  }
  const { width, height } = grid;
  const toTidal = measureChamfer(tidal.sea, width, height, 1);
  const toOpen = measureChamfer(open, width, height, 1);
  const isFord = new Uint8Array(heights.length);
  const wet = Uint8Array.from(kept, (value, at) => (value && heights[at] < surface ? 1 : 0));

  for (const ford of courses.fords) {
    forEachInDisc(grid, ford.point, ford.halfLength + courses.courses[ford.course].stations[ford.station].halfWidth, (at) => (isFord[at] = tidal.under[at]));
  }
  for (let at = 0; at < heights.length; at++) {
    if (wet[at] && open[at] && toTidal[at] <= MOUTH_REACH) {
      const shelf = surface - Math.min(SEA_DEPTH, EDGE_DEPTH + toShore[at] * CELL_SIZE * SEA_SHELF);

      heights[at] += (shelf - heights[at]) * smoothstep(0, CHANNEL_FADE, toTidal[at] * CELL_SIZE);
    }
  }
  const floor = blurField(Float32Array.from(heights, (value, at) => (wet[at] ? value - surface : 0)), width, height, CHANNEL_BLUR);
  const share = blurField(Float32Array.from(wet), width, height, CHANNEL_BLUR);

  for (let at = 0; at < heights.length; at++) {
    if (wet[at] && !isFord[at] && toTidal[at] <= MOUTH_REACH) {
      const upstream = open[at] ? 1 : 1 - smoothstep(0, CHANNEL_FADE, toOpen[at] * CELL_SIZE);
      const fade = upstream * (1 - smoothstep(MOUTH_REACH * 0.6, MOUTH_REACH, toTidal[at]));

      heights[at] = Math.min(surface - EDGE_DEPTH, heights[at] + (surface + floor[at] / share[at] - heights[at]) * fade);
    }
  }
};

const liftTidalRibbons = ({ water }: MapPlan, carved: CarvedWater, surface: number): void => {
  if (!water.tidal.size) {
    return;
  }
  carved.ribbons.filter(({ kind, isFord, height }) => kind === 'river' && !isFord && height === surface).forEach((ribbon) => (ribbon.height += 1));
  carved.standing.filter(({ kind, height }) => kind === 'river' && height === surface - 1).forEach((body) => (body.height += 1));
};

const shapePlains = ({ grid, water }: MapPlan): Float32Array => {
  const { width, height } = grid;
  const inside = new Uint8Array(width * height);

  for (const arms of water.deltas) {
    const [apex] = arms[0];
    const middle = arms.reduce(([x, y], arm) => [x + arm[arm.length - 1][0] / arms.length, y + arm[arm.length - 1][1] / arms.length], [0, 0]);
    const heading = Math.atan2(middle[1] - apex[1], middle[0] - apex[0]);
    const angleOf = ([x, y]: WorldPoint) => {
      const turn = Math.atan2(y - apex[1], x - apex[0]) - heading;

      return Math.atan2(Math.sin(turn), Math.cos(turn));
    };
    const sorted = [...arms].sort((a, b) => angleOf(a[a.length - 1]) - angleOf(b[b.length - 1]));

    sorted.slice(1).forEach((arm, at) => fillPolygon([...sorted[at], ...[...arm].reverse()], grid, (sample) => (inside[sample] = 1)));
  }
  if (!water.deltas.length) {
    return new Float32Array(width * height);
  }
  const depth = measureChamfer(inside, width, height, 0);
  const around = measureChamfer(inside, width, height, 1);

  return blurField(Float32Array.from(depth, (value, at) => smoothstep(-PLAIN_EDGE, PLAIN_EDGE * 0.5, inside[at] ? value : -around[at])), width, height, 3);
};

const shareCliffs = ({ grid, terraces }: MapPlan, sea: Uint8Array, rivers: Uint8Array, beachWidth: number, seed: number): Float32Array => {
  const { width, height } = grid;
  const count = width * height;
  const cliffs = new Float32Array(count).fill(1);
  const toSea = measureChamfer(sea, width, height, 1);
  const toMerged = measureChamfer(terraces.merged, width, height, 1);
  const toWild = measureChamfer(terraces.wild, width, height, 1);
  const inlandOf = (at: number): WorldPoint => {
    const reach = 4;
    const dx = toSea[at + reach] - toSea[at - reach];
    const dy = toSea[at + reach * width] - toSea[at - reach * width];
    const length = Math.hypot(dx, dy) || 1;

    return [dx / length, dy / length];
  };
  const shore = [...toSea.keys()].filter((at) => toSea[at] > 0 && toSea[at] <= 1 && toWild[at] * CELL_SIZE > COVE_WIDTHS[1] && grid.getEdgeDistance(...grid.toWorld(at % width, Math.floor(at / width))) > COVE_WIDTHS[1]);
  const wanted = Math.min(COVES[1], Math.max(COVES[0], Math.round((shore.length * CELL_SIZE) / COVE_SPACING)));
  const coves: { foot: WorldPoint; head: WorldPoint; halfWidth: number }[] = [];

  for (const share of [1, 0.6, 0.25]) {
    const candidates = shore
      .filter((at) => toMerged[at] * CELL_SIZE > beachWidth * share)
      .map((at) => ({ at, luck: hashPoint(at, 0xc0fe, seed) }))
      .sort((a, b) => a.luck - b.luck);

    for (const { at } of candidates) {
      if (coves.length >= (share === 1 ? wanted : COVES[0])) {
        break;
      }
      const foot = grid.toWorld(at % width, Math.floor(at / width));

      if (coves.some((cove) => Math.hypot(cove.foot[0] - foot[0], cove.foot[1] - foot[1]) < COVE_SPACING * 0.6)) {
        continue;
      }
      const [dx, dy] = inlandOf(at);

      coves.push({ foot, head: [foot[0] + dx * beachWidth, foot[1] + dy * beachWidth], halfWidth: COVE_WIDTHS[0] + (COVE_WIDTHS[1] - COVE_WIDTHS[0]) * ((hashPoint(at, 0x51de, seed) % 1000) / 1000) });
    }
  }
  const toRiver = rivers.some((value) => value) ? measureChamfer(rivers, width, height, 1) : undefined;

  for (let at = 0; at < count; at++) {
    const point = grid.toWorld(at % width, Math.floor(at / width));

    for (const { foot, head, halfWidth } of coves) {
      cliffs[at] = Math.min(cliffs[at], smoothstep(halfWidth, halfWidth + COVE_FADE, getSegmentDistance(point, foot, head)));
    }
    if (toRiver) {
      cliffs[at] = Math.min(cliffs[at], smoothstep(beachWidth * 0.55, beachWidth * 1.1, toRiver[at] * CELL_SIZE));
    }
  }
  return cliffs;
};

const keepOpenWater = (wet: Uint8Array, width: number, height: number, least: number): Uint8Array => {
  const kept = new Uint8Array(wet.length);
  const seen = new Uint8Array(wet.length);

  for (let first = 0; first < wet.length; first++) {
    if (!wet[first] || seen[first]) {
      continue;
    }
    const body = [first];

    seen[first] = 1;
    for (let at = 0; at < body.length; at++) {
      const sample = body[at];
      const column = sample % width;

      for (const next of [column > 0 ? sample - 1 : -1, column < width - 1 ? sample + 1 : -1, sample - width, sample + width]) {
        if (next >= 0 && next < width * height && wet[next] && !seen[next]) {
          seen[next] = 1;
          body.push(next);
        }
      }
    }
    const isOpen = body.some((sample) => sample % width === 0 || sample % width === width - 1 || sample < width || sample >= width * (height - 1));

    if (isOpen && body.length >= least) {
      body.forEach((sample) => (kept[sample] = 1));
    }
  }
  return kept;
};

const easeBanks = (plan: MapPlan, heights: Float32Array, water: TerraceWater, seaWet: Uint8Array, still: Uint8Array): void => {
  const { grid, terraces } = plan;
  const levels = plan.water.levels;

  forEachInWater(grid, water, BANK_EASE, (at, distance, level) => {
    if (distance <= 0 || seaWet[at] || still[at] || (plan.water.tidal.size && level < toLevel(0)) || terraces.wild[at] || Math.abs(heights[at] - levels[level]) > LEVEL_TOLERANCE) {
      return;
    }
    const top = levels[level];

    heights[at] = top + (heights[at] - top) * smoothstep(0, BANK_EASE, distance);
  });
};
