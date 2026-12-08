import { CELL_SIZE } from '../../../formats/map/mapGround';
import { toPlainAnchors, type WorldPoint } from '../layoutAnchors';
import { getFractalNoise, getValueNoise, smoothstep } from '../noise';
import { findShoreLines, measureShoreField, outlineShores } from '../waterBodies';
import { carveWater, WATER_BELOW_BANK, type CarvedWater } from './carveWater';
import { forEachInBridge, placeBridges, shapeBridgeBanks } from '../plan/planBridges';
import { forEachInDisc } from '../plan/planTerraces';
import type { LayoutGraph } from '../plan/planLayoutGraph';
import { blurField, measureChamfer } from '../plan/planGrid';
import type { TerracePlan } from '../plan/planTerraces';
import type { WaterCourse } from '../plan/planWaterCourses';
import { forEachInWater, type TerraceWater } from '../plan/planWaterLayers';
import type { TerrainPlanSettings } from './terrainPlanSettings';
import { dressWater } from './dressWater';
import { dressFalls } from './dressFalls';
import { RIM_STYLES, type RimStyle } from '../archetypes/archetypeTypes';
import { floodBasin, keepBodies } from './shapeLakes';
import type { StreamPlan } from './flowStreams';
import type { MapPlan } from '../plan/planMap';
import { toLevel } from '../plan/planWater';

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

const SEA_INSET = 90;
const SEA_WANDER = 70;
const SEA_WANDER_SCALE = 520;

const SEA_DEPTH = 20;
const SEA_SHELF = 0.12;

const BEACH_WIDTH = 190;
const BEACH_RISE = 12;

export interface CarvedHydrology {
  water: CarvedWater;
  terraceWater: TerraceWater;
  decks: Uint8Array;
  lakeWet: Uint8Array;
  seaWet: Uint8Array;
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
}

const RAGGED_RIMS = new Set((['brokenCliff', 'steppedTerraces'] satisfies RimStyle[]).map((style) => RIM_STYLES.indexOf(style) + 1));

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
  const carved = carveWater(
    { anchors: toPlainAnchors(anchors) } as unknown as LayoutGraph,
    { seed, water: 'none' } as unknown as TerrainPlanSettings,
    grid,
    { water: terraceWater, layerHeights: water.levels } as unknown as TerracePlan,
    new Uint8Array(count),
    heights,
    { fordDepth: SHALLOW_DEPTH, streamDepth: SHALLOW_DEPTH },
  );

  if (water.lakes.length) {
    const toShore = measureChamfer(lakeWet, width, height, 0);
    const toWater = measureChamfer(lakeWet, width, height, 1);

    for (let at = 0; at < count; at++) {
      const level = lakeLevel[at];

      if (level >= 0) {
        const surface = water.levels[level] - WATER_BELOW_BANK;

        heights[at] = surface - Math.min(LAKE_DEPTH, EDGE_DEPTH + toShore[at] * CELL_SIZE * LAKE_SHELF);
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
        carved.shores.push(...findShoreLines(points, anchors.size));
      }
    }
    if (carved.mainKind === 'none') {
      carved.mainKind = 'lake';
    }
  }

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
  easeBanks(plan, heights, terraceWater);
  const { rimStyles } = options;

  carved.objects.push(
    ...dressFalls({
      grid,
      heights,
      falls: carved.falls,
      isRagged: (point) => {
        const [column, row] = grid.toSample(...point);

        return !!rimStyles && [-3, 0, 3].some((dy) => [-3, 0, 3].some((dx) => RAGGED_RIMS.has(rimStyles[Math.round(row + dy) * width + Math.round(column + dx)] ?? 0)));
      },
      seed,
    }),
  );
  carved.objects.push(
    ...dressWater({
      grid,
      water: terraceWater,
      levels: water.levels,
      heights,
      shores: carved.standing.filter((body) => body.kind === 'lake').map((body) => ({ points: body.points, surface: body.height })),
      seed,
    }),
  );
  carved.hasWaterGroups = true;
  return { water: carved, terraceWater, decks, lakeWet, seaWet };
};

const carveSea = (plan: MapPlan, heights: Float32Array, carved: CarvedWater, courses: TerraceWater, seed: number): Uint8Array => {
  const { grid, water, graph, terraces, roles, anchors } = plan;
  const { width, height } = grid;
  const count = width * height;
  const wet = new Uint8Array(count);

  if (!water.seas.length) {
    return wet;
  }
  const seas = new Set(water.seas);
  const inside = Uint8Array.from(graph.labels, (label, at) => (seas.has(label) && !terraces.wild[at] ? 1 : 0));
  const land = Uint8Array.from(graph.labels, (label, at) => (inside[at] || roles.roles[label] === 'water' ? 0 : 1));
  const fromLand = blurField(measureChamfer(land, width, height, 1), width, height, LAKE_BLUR);

  for (let at = 0; at < count; at++) {
    if (!inside[at]) {
      continue;
    }
    const [x, y] = grid.toWorld(at % width, Math.floor(at / width));
    const wander = (getFractalNoise(x, y, SEA_WANDER_SCALE, seed ^ 0x5ea1, 2) - 0.5) * 2 * SEA_WANDER;

    wet[at] = fromLand[at] * CELL_SIZE + wander > SEA_INSET ? 1 : 0;
  }
  courses.courses.forEach((course, index) =>
    course.stations.forEach(({ point, halfWidth }, at) => {
      if (courses.layers[index][at] === toLevel(0) - 1) {
        forEachInDisc(grid, point, halfWidth, (sample) => (wet[sample] = seas.has(graph.labels[sample]) ? 1 : wet[sample]));
      }
    }),
  );
  const kept = dropSmallBodies(wet, width, height, LEAST_BODY);
  const surface = water.levels[toLevel(0) - 1] - WATER_BELOW_BANK;
  const lowest = water.levels[toLevel(0)];
  const toShore = measureChamfer(kept, width, height, 0);
  const toSea = measureChamfer(kept, width, height, 1);
  const isChannel = new Uint8Array(count);

  forEachInWater(grid, courses, 0, (at, _, level) => (isChannel[at] = level > toLevel(0) - 1 ? 1 : 0));

  for (let at = 0; at < count; at++) {
    if (kept[at]) {
      heights[at] = Math.min(heights[at], surface - Math.min(SEA_DEPTH, EDGE_DEPTH + toShore[at] * CELL_SIZE * SEA_SHELF));
    } else if (toSea[at] * CELL_SIZE < BEACH_WIDTH && !terraces.wild[at] && !isChannel[at] && heights[at] < lowest + BEACH_RISE) {
      const ease = smoothstep(0, BEACH_WIDTH, toSea[at] * CELL_SIZE);

      heights[at] = surface - EDGE_DEPTH + (heights[at] - surface + EDGE_DEPTH) * ease;
    }
  }
  for (const points of outlineShores(measureShoreField(kept, width, height), grid)) {
    carved.standing.push({ kind: 'sea', height: surface, points });
  }
  const dry = Uint8Array.from(kept, (value) => 1 - value);

  for (const points of outlineShores(measureShoreField(dry, width, height), grid)) {
    carved.shores.push(...findShoreLines([...points].reverse(), anchors.size));
  }
  carved.mainKind = 'sea';
  return kept;
};

const dropSmallBodies = (wet: Uint8Array, width: number, height: number, least: number): Uint8Array => {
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
    if (body.length >= least) {
      body.forEach((sample) => (kept[sample] = 1));
    }
  }
  return kept;
};

const easeBanks = (plan: MapPlan, heights: Float32Array, water: TerraceWater): void => {
  const { grid, terraces } = plan;
  const levels = plan.water.levels;

  forEachInWater(grid, water, BANK_EASE, (at, distance, level) => {
    if (distance <= 0 || terraces.wild[at] || Math.abs(heights[at] - levels[level]) > LEVEL_TOLERANCE) {
      return;
    }
    const top = levels[level];

    heights[at] = top + (heights[at] - top) * smoothstep(0, BANK_EASE, distance);
  });
};
