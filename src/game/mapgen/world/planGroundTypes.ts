import { CELL_SIZE, DEEP, WET } from '../../../formats/map/mapGround';
import { HEIGHT_STEP } from '../terrain/shapedTerrain';
import { sampleSymmetricNoise, type WorldPoint } from '../layoutAnchors';
import { getValueNoise, smoothstep } from '../noise';
import type { ShapedTerrain } from '../terrain/shapedTerrain';
import type { GroundPart, GroundSet } from './groundSets';
import { blurField, createPlanGrid, measureChamfer, sampleField, type PlanGrid } from '../plan/planGrid';
import { createFieldWarp, NATURAL_SHARES, sampleNaturalField, warpField } from '../plan/naturalFields';
import { getSegmentDistance, listRoutePoints } from '../plan/planLayoutGraph';
import { forEachInRamp } from '../plan/planTerraces';
import { MIN_ALTITUDE_RANGE, getMixClimate, rankBiomes, readClimate } from '../biomes/biomeMix';
import { findBiomeProfile, type ClimatePlace } from '../biomes/biomeProfiles';

export interface GroundPlan {
  width: number;
  height: number;
  names: string[];
  types: Uint16Array;
  ranks: Uint8Array;
  parts: Uint8Array;
  biomes: Uint8Array;
}

export const GROUND_PARTS: readonly GroundPart[] = ['grass', 'meadow', 'floor', 'dirt', 'path', 'stone', 'shore', 'bed', 'ford', 'rock', 'snow', 'cliff'];

export const CLIFF_SLOPE = 0.75;

const ROCK_INCLINE = 0.45;
const ROCKY_INCLINE = 0.36;

const SNOW_RISE = 60;
const SNOW_WANDER = 70;

const SHORE_REACH: [number, number] = [1.2, 2.2];
const BEACH_REACH = 2;

const SEA_BEACH = 8;

const TRAIL_HALF_WIDTH: [number, number] = [0.6, 1.1];
const TRAIL_BREAK = 0.3;

const TRAIL_TAPER = 8;

const TRAIL_FRINGE = 1.4;

const CROSSING_TRAIL = 160;

const BASE_TRODDEN = 0.45;
const BASE_WORN = 1.1;

const SITE_DIRT = 65;
const SITE_WORN = 110;

const SITE_STONE = 28;

const SCREE_REACH: [number, number] = [0.6, 1.6];
const APRON_REACH: [number, number] = [0.8, 2.2];

const WARP_SCALE = 480;
const WARP_REACH = 4;

const EDGE_CONTRAST = 2;

const SHIFT_STRENGTH = 0.5;

const LUSH_SCALE = 420;
const DRIFT_SCALE = 180;
const BREAK_SCALE = 150;
const FLECK_SCALE = 90;
const FRAY_SCALE = 120;
const AREA_SCALE = 1100;
const REGION_SCALE = 2000;

const WET_REACH = 12;
const DRY_REACH = 6;

const RELIEF_RADII: [number, number] = [2, 10];
const RELIEF_RISE = 15;

const LUSH_WEIGHTS = { grain: 0.4, water: 0.2, hollow: 0.25, rock: 0.1, height: 0.05 };

const MEADOW_SHARE = 0.12;
const MEADOW_BREAK = 0.4;
const DRIFT_SHARE = 0.3;
const FLECK_SHARE = 0.1;

const GRASS_BANDS = 5;

const BARE_LINE = 0.55;

const BELT = 0.05;
const BELT_SCALE = 260;

const FORD_REACH = 90;

const CLIMATE_WET_REACH = 40;

const HOME_REACH = 600;
const HOME_FADE = 400;

const DEFAULT_CLIMATE: ClimatePlace = { temperature: 0.5, moisture: 0.5 };

const measureStartDistance = (grid: PlanGrid, points: readonly WorldPoint[]): Float32Array =>
  Float32Array.from({ length: grid.width * grid.height }, (_, at) => {
    const x = at % grid.width;
    const [px, py] = grid.toWorld(x, (at - x) / grid.width);

    return points.reduce((least, [qx, qy]) => Math.min(least, Math.hypot(px - qx, py - qy)), Infinity);
  });

const EDGE_CLIFF_BAND = 400;

const MOUNTAIN_CLIFF = 1;
const RIM_CLIFF = 2;

const CLIFF_PICK_SCALE = 900;

export const MIN_PATCH = 6;

export const readCell = (samples: ArrayLike<number>, width: number, height: number, x: number, y: number) => {
  const x1 = Math.min(width - 1, x + 1);
  const y1 = Math.min(height - 1, y + 1);
  const corners = [samples[y * width + x], samples[y * width + x1], samples[y1 * width + x], samples[y1 * width + x1]].map((value) => value * HEIGHT_STEP);
  const alongX = (corners[1] - corners[0] + corners[3] - corners[2]) / 2;
  const alongY = (corners[2] - corners[0] + corners[3] - corners[1]) / 2;

  return {
    height: (corners[0] + corners[1] + corners[2] + corners[3]) / 4,
    slope: (Math.max(...corners) - Math.min(...corners)) / CELL_SIZE,
    incline: Math.hypot(alongX, alongY) / CELL_SIZE,
  };
};

const markLine = (mask: Uint8Array, grid: PlanGrid, a: WorldPoint, b: WorldPoint) => {
  const [ax, ay] = grid.toSample(...a);
  const [bx, by] = grid.toSample(...b);
  const steps = Math.ceil(Math.hypot(bx - ax, by - ay) * 2);

  for (let step = 0; step <= steps; step++) {
    const column = Math.round(ax + ((bx - ax) * step) / Math.max(1, steps));
    const row = Math.round(ay + ((by - ay) * step) / Math.max(1, steps));

    if (column >= 0 && row >= 0 && column < grid.width && row < grid.height) {
      mask[row * grid.width + column] = 1;
    }
  }
};

const pickBy = (names: readonly string[], value: number): string => names[Math.min(names.length - 1, Math.floor(Math.max(0, value) * names.length))];

const readQuantile = (sorted: Float32Array, share: number): number => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(share * sorted.length)))] : 0);

const labelRegions = (mask: Uint8Array, width: number, height: number): { labels: Int32Array; count: number } => {
  const labels = new Int32Array(width * height);
  const queue = new Int32Array(width * height);
  let count = 0;

  for (let seed = 0; seed < mask.length; seed++) {
    if (!mask[seed] || labels[seed]) {
      continue;
    }
    count++;
    let head = 0;
    let tail = 0;

    labels[seed] = count;
    queue[tail++] = seed;
    while (head < tail) {
      const at = queue[head++];
      const x = at % width;
      const y = (at - x) / width;

      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          const next = ny * width + nx;

          if (nx >= 0 && ny >= 0 && nx < width && ny < height && mask[next] === mask[seed] && !labels[next]) {
            labels[next] = count;
            queue[tail++] = next;
          }
        }
      }
    }
  }
  return { labels, count };
};

export const mergeSpeckles = (plan: Pick<GroundPlan, 'width' | 'height' | 'types' | 'parts'>, isOpen: (part: number) => boolean, least = MIN_PATCH): number => {
  const { width, height, types, parts } = plan;
  const count = width * height;
  const seen = new Uint8Array(count);
  const queue = new Int32Array(count);
  let merged = 0;

  for (let first = 0; first < count; first++) {
    if (seen[first] || !isOpen(parts[first])) {
      continue;
    }
    const type = types[first];
    let head = 0;
    let tail = 0;
    const border = new Map<number, { cells: number; part: number }>();

    seen[first] = 1;
    queue[tail++] = first;
    while (head < tail) {
      const cell = queue[head++];
      const x = cell % width;

      for (const next of [x > 0 ? cell - 1 : -1, x < width - 1 ? cell + 1 : -1, cell >= width ? cell - width : -1, cell + width < count ? cell + width : -1]) {
        if (next < 0) {
          continue;
        }
        if (types[next] === type && isOpen(parts[next])) {
          if (!seen[next]) {
            seen[next] = 1;
            queue[tail++] = next;
          }
        } else if (isOpen(parts[next])) {
          const held = border.get(types[next]);

          border.set(types[next], { cells: (held?.cells ?? 0) + 1, part: parts[next] });
        }
      }
    }
    if (tail >= least || !border.size) {
      continue;
    }
    const [next, { part }] = [...border].sort((a, b) => b[1].cells - a[1].cells || a[0] - b[0])[0];

    for (let at = 0; at < tail; at++) {
      types[queue[at]] = next;
      parts[queue[at]] = part;
    }
    merged += tail;
  }
  return merged;
};

export const planGroundTypes = (terrain: ShapedTerrain, sets: readonly GroundSet[]): GroundPlan => {
  const { settings, samples, graph, terraces, barriers, ground } = terrain;
  const { width, height, border } = settings;
  const seed = settings.seed | 0;
  const grid = createPlanGrid(width, height, border);
  const { anchors } = graph;
  const count = width * height;
  const field = (scale: number, salt: number, octaves = 2) => {
    const spec = { scale, seed: seed ^ salt, octaves };

    return terrain.hasNaturalDetails ? sampleNaturalField(grid, anchors, spec, NATURAL_SHARES.ground) : sampleField(grid, anchors, spec);
  };
  const warp = createFieldWarp(field(WARP_SCALE, 0x1f3d), width, height, WARP_REACH);
  const warped = (values: ArrayLike<number>, strength = 1) => warpField(values, warp, width, height, strength);
  const names: string[] = [];
  const nameIndex = new Map<string, number>();
  const toType = (name: string) => {
    let index = nameIndex.get(name);

    if (index === undefined) {
      index = names.length;
      names.push(name);
      nameIndex.set(name, index);
    }
    return index;
  };

  toType(sets[0].grass[0][0]);

  const flagAt = (x: number, y: number) => ground.flags[Math.min(height - 2, y) * ground.columns + Math.min(width - 2, x)] ?? 0;
  const cellHeights = new Float32Array(count);
  const slopes = new Float32Array(count);
  const inclines = new Float32Array(count);
  const wet = new Uint8Array(count);
  const sea = new Uint8Array(count);
  const steep = new Uint8Array(count);
  const rough = new Uint8Array(count);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * width + x;
      const cell = readCell(samples, width, height, x, y);

      cellHeights[at] = cell.height;
      slopes[at] = cell.slope;
      inclines[at] = cell.incline;
      wet[at] = flagAt(x, y) & WET ? 1 : 0;
      steep[at] = cell.slope >= CLIFF_SLOPE ? 1 : 0;
      rough[at] = steep[at] || cell.incline >= ROCKY_INCLINE ? 1 : 0;
    }
  }
  if (terrain.sea) {
    const toSea = measureChamfer(terrain.sea, width, height, 1);

    toSea.forEach((distance, at) => (sea[at] = distance <= SEA_BEACH ? 1 : 0));
  } else if (settings.water === 'coast' && anchors.coast) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        sea[y * width + x] = anchors.getCoastDistance(...grid.toWorld(x, y)) < anchors.coastReach * 1.2 ? 1 : 0;
      }
    }
  }
  const toWater = measureChamfer(wet, width, height, 1);
  const toCliff = measureChamfer(steep, width, height, 1);
  const toRough = measureChamfer(rough, width, height, 1);
  const relief = ((near, wide) => near.map((value, at) => value - wide[at]))(
    blurField(cellHeights, width, height, RELIEF_RADII[0]),
    blurField(cellHeights, width, height, RELIEF_RADII[1]),
  );

  const routeLines = new Uint8Array(count);
  const rampLines = new Uint8Array(count);
  const trailEnds = new Uint8Array(count);
  const markEnd = (point: WorldPoint) => markLine(trailEnds, grid, point, point);
  const hasRouteTrails = terrain.hasRouteTrails === true;
  const crossings = [...terraces.water.fords, ...terraces.water.bridges];

  for (const route of graph.routes) {
    const [from, to] = [graph.places[route.from], graph.places[route.to]];
    const points = listRoutePoints(graph, route);
    const segments = points.slice(1).map((point, at): [WorldPoint, WorldPoint] => [points[at], point]);
    const isCrossing = segments.some(([a, b]) => crossings.some((crossing) => getSegmentDistance(crossing.point, a, b) < 40));

    if (hasRouteTrails && (from.kind === 'start' || to.kind === 'start' || isCrossing)) {
      segments.forEach(([a, b]) => markLine(routeLines, grid, a, b));
      markEnd(points[0]);
      markEnd(points[points.length - 1]);
      continue;
    }
    for (const [a, b] of segments) {
      for (const { point } of crossings.filter((crossing) => getSegmentDistance(crossing.point, a, b) < 40)) {
        const [ax, ay] = a;
        const [dx, dy] = [b[0] - ax, b[1] - ay];
        const length = Math.hypot(dx, dy) || 1;
        const along = ((point[0] - ax) * dx + (point[1] - ay) * dy) / length;
        const at = (distance: number): WorldPoint => {
          const t = Math.min(1, Math.max(0, distance / length));

          return [ax + dx * t, ay + dy * t];
        };
        const [near, far] = [at(along - CROSSING_TRAIL), at(along + CROSSING_TRAIL)];

        markLine(routeLines, grid, near, far);
        markEnd(near);
        markEnd(far);
      }
    }
  }
  for (const ramp of terraces.ramps) {
    const half = ramp.length / 2;

    markEnd([ramp.centre[0] - ramp.direction[0] * half, ramp.centre[1] - ramp.direction[1] * half]);
    markEnd([ramp.centre[0] + ramp.direction[0] * half, ramp.centre[1] + ramp.direction[1] * half]);
    forEachInRamp(grid, ramp, 0, (at, _along, across) => {
      if (Math.abs(across) < CELL_SIZE) {
        rampLines[at] = 1;
      }
    });
  }
  const toRamp = measureChamfer(rampLines, width, height, 1);
  const toEnd = measureChamfer(trailEnds, width, height, 1);
  const toLine = warped(measureChamfer(routeLines, width, height, 1), SHIFT_STRENGTH).map(
    (value, at) => Math.min(value, toRamp[at]) / Math.max(0.1, Math.min(1, toEnd[at] / TRAIL_TAPER)),
  );
  const fords = terraces.water.fords.map((ford) => ({ point: ford.point, reach: ford.halfLength + FORD_REACH }));
  const starts = anchors.starts;
  const sites = graph.places.filter((place) => place.kind !== 'start' && place.kind !== 'farm');
  const castle = graph.zoneRadius - 40;
  const nearest = (points: readonly WorldPoint[]) =>
    warped(
      Float32Array.from({ length: count }, (_, at) => {
        const x = at % width;
        const [px, py] = grid.toWorld(x, (at - x) / width);

        return points.reduce((least, [qx, qy]) => Math.min(least, Math.hypot(px - qx, py - qy)), Infinity);
      }).map((value) => Math.min(value, 1e5)),
      SHIFT_STRENGTH,
    );
  const toStart = nearest(starts);
  const toSite = nearest(sites.map((site) => site.point));

  const lushNoise = warped(field(LUSH_SCALE, 0x3e09, 5));
  const driftNoise = warped(field(DRIFT_SCALE, 0x6b10, 4));
  const breakNoise = warped(field(BREAK_SCALE, 0x3b7d, 3));
  const stretch = (values: Float32Array) => values.map((value) => Math.min(1, Math.max(0, 0.5 + (value - 0.5) * EDGE_CONTRAST)));
  const fray = stretch(warped(field(FRAY_SCALE, 0x44a1, 3)));
  const trailNoise = warped(field(160, 0x5a2f));
  const rockNoise = stretch(warped(field(180, 0x2d55, 3)));
  const snowNoise = warped(field(320, 0x91b3));
  const areaNoise = field(AREA_SCALE, 0x51c3);
  const kindNoise = field(AREA_SCALE, 0x2d17);
  const driftPick = warped(field(DRIFT_SCALE * 3, 0x19e7, 2));
  const fleckNoise = warped(field(FLECK_SCALE, 0x6c3b, 2));
  const isMixed = sets.length > 1;
  const climateNoise = isMixed ? [field(REGION_SCALE, 0x6a09, 3), field(REGION_SCALE, 0x6a09 + 7919, 3)] : [];
  const beltNoise = isMixed ? stretch(warped(field(BELT_SCALE, 0x7d31, 3))) : undefined;
  const topHeight = terraces.layerHeights[terraces.layerHeights.length - 1];
  const baseHeight = terraces.layerHeights[0];
  const places = sets.map((set) => findBiomeProfile(set.id)?.climate ?? DEFAULT_CLIMATE);
  const mix = getMixClimate(
    places,
    sets.map((set) => findBiomeProfile(set.id)?.weather === 1),
  );
  const toAnyStart = isMixed && starts.length ? measureStartDistance(grid, starts) : undefined;
  const toWaterWide = isMixed ? measureChamfer(wet, width, height, 1) : undefined;
  const walkableTop = terraces.layerHeights[Math.max(0, terraces.layerHeights.length - 2)];
  const altitudeRange = Math.max(MIN_ALTITUDE_RANGE, cellHeights.reduce((top, value) => Math.max(top, value), 0) - walkableTop);

  const biomeAt = (at: number): number => {
    if (!isMixed) {
      return 0;
    }
    const isMountain = barriers.footprint[at] === 1;
    const altitude = (cellHeights[at] - walkableTop) / altitudeRange;
    const wetness = Math.max(0, 1 - toWaterWide![at] / CLIMATE_WET_REACH);
    const climate = readClimate(mix, [climateNoise[0][at], climateNoise[1][at]], altitude, wetness);
    const home = toAnyStart && !isMountain ? 1 - smoothstep(HOME_REACH, HOME_REACH + HOME_FADE, toAnyStart[at]) : 0;

    if (home >= 1) {
      return 0;
    }
    const pulled = home ? places.map((place, index) => (index ? place : { temperature: place.temperature + (climate.temperature - place.temperature) * home, moisture: place.moisture + (climate.moisture - place.moisture) * home })) : places;
    const { best, second, margin } = rankBiomes(climate, pulled);

    return second >= 0 && margin < BELT && beltNoise![at] > 0.5 + (0.5 * margin) / BELT ? second : best;
  };

  const types = new Uint16Array(count);
  const parts = new Uint8Array(count);
  const biomes = new Uint8Array(count);
  const cliffs = new Uint8Array(count);
  const partIndex = Object.fromEntries(GROUND_PARTS.map((part, at) => [part, at])) as Record<GroundPart, number>;
  const lushness = new Float32Array(count).fill(NaN);
  const bareness = new Float32Array(count);
  const setPart = (at: number, part: GroundPart, name: string) => {
    parts[at] = partIndex[part];
    types[at] = toType(name);
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * width + x;
      const point = grid.toWorld(x, y);
      const biome = biomeAt(at);
      const set = sets[biome];
      const isFord = fords.some(({ point: [fx, fy], reach }) => Math.hypot(point[0] - fx, point[1] - fy) < reach);
      const isMountain = barriers.footprint[at] === 1;
      const incline = inclines[at];
      const trailEdge = TRAIL_HALF_WIDTH[0] + TRAIL_HALF_WIDTH[1] * trailNoise[at];

      biomes[at] = biome;
      if (steep[at]) {
        parts[at] = partIndex.cliff;
        cliffs[at] = isMountain ? MOUNTAIN_CLIFF : RIM_CLIFF;
      } else if (wet[at]) {
        setPart(at, isFord && !(flagAt(x, y) & DEEP) ? 'ford' : 'bed', pickBy(isFord && !(flagAt(x, y) & DEEP) ? set.ford : set.bed, areaNoise[at]));
      } else if (set.snow.length && (isMountain || incline >= ROCKY_INCLINE) && cellHeights[at] > topHeight + SNOW_RISE + SNOW_WANDER * snowNoise[at]) {
        setPart(at, 'snow', pickBy(set.snow, areaNoise[at]));
      } else if (
        incline >= ROCK_INCLINE ||
        (incline >= ROCKY_INCLINE && rockNoise[at] > 0.75 - (incline - ROCKY_INCLINE) * 1.5) ||
        (toCliff[at] <= SCREE_REACH[0] + SCREE_REACH[1] * rockNoise[at] && toRamp[at] > 1.5)
      ) {
        setPart(at, 'rock', pickBy(set.rock, areaNoise[at]));
      } else if (toWater[at] <= SHORE_REACH[0] + SHORE_REACH[1] * fray[at] + (sea[at] ? BEACH_REACH : 0)) {
        setPart(at, 'shore', pickBy(set.shore, kindNoise[at]));
      } else if (isMountain) {
        setPart(at, rockNoise[at] > 0.5 ? 'rock' : 'dirt', rockNoise[at] > 0.5 ? pickBy(set.rock, areaNoise[at]) : pickBy(set.dirt, kindNoise[at]));
      } else if (toSite[at] < SITE_STONE * (0.6 + fray[at])) {
        setPart(at, 'stone', pickBy(set.stone, areaNoise[at]));
      } else if (toLine[at] <= trailEdge && trailNoise[at] > TRAIL_BREAK) {
        setPart(at, isFord ? 'ford' : 'path', isFord ? pickBy(set.ford, areaNoise[at]) : set.path[0]);
      } else if (
        toStart[at] < castle * BASE_TRODDEN * (0.7 + 0.6 * fray[at]) ||
        toSite[at] < SITE_DIRT * (0.6 + fray[at]) ||
        (toStart[at] < castle * BASE_WORN && fray[at] > 1 - (castle * BASE_WORN - toStart[at]) / (castle * (BASE_WORN - BASE_TRODDEN))) ||
        (toSite[at] < SITE_WORN && fray[at] > 1 - (SITE_WORN - toSite[at]) / (SITE_WORN - SITE_DIRT))
      ) {
        setPart(at, 'path', set.path[set.path.length - 1]);
      } else if (toLine[at] <= trailEdge + TRAIL_FRINGE * fray[at] && fray[at] > 0.5) {
        setPart(at, 'path', set.path[0]);
      } else if (toRough[at] <= APRON_REACH[0] + APRON_REACH[1] * rockNoise[at]) {
        setPart(at, 'dirt', pickBy(set.dirt, kindNoise[at]));
      } else {
        const wetness = Math.max(0, 1 - toWater[at] / WET_REACH);
        const hollow = Math.max(-1, Math.min(1, -relief[at] / RELIEF_RISE));
        const dryness = Math.max(0, 1 - toRough[at] / DRY_REACH);
        const rise = topHeight > baseHeight ? (cellHeights[at] - baseHeight) / (topHeight - baseHeight) : 0;

        bareness[at] = 0.6 * Math.max(0, -hollow) + 0.4 * dryness + breakNoise[at] - 0.5;
        lushness[at] =
          lushNoise[at] + LUSH_WEIGHTS.grain * (fray[at] - 0.5) + LUSH_WEIGHTS.water * wetness + LUSH_WEIGHTS.hollow * hollow - LUSH_WEIGHTS.rock * dryness - LUSH_WEIGHTS.height * Math.max(0, Math.min(1, rise));
      }
    }
  }

  const openLushness = lushness.filter((value) => !Number.isNaN(value)).sort();
  const meadowLine = readQuantile(openLushness, 1 - MEADOW_SHARE);
  const isGrass = (at: number) => lushness[at] < meadowLine && bareness[at] <= BARE_LINE;
  const overGrass = (values: Float32Array) => values.filter((_, at) => isGrass(at)).sort();
  const grassLushness = overGrass(lushness);
  const driftLine = readQuantile(overGrass(driftNoise), 1 - DRIFT_SHARE);
  const fleckLine = readQuantile(overGrass(fleckNoise), 1 - FLECK_SHARE);
  const tones = sets.map((set) => {
    const banded = set.grass.slice(0, GRASS_BANDS);
    const ranks = [...banded.keys()];
    const arranged = [...ranks.filter((rank) => rank % 2 === 0 && rank > 0).reverse(), 0, ...ranks.filter((rank) => rank % 2 === 1)].map((rank) => banded[rank]);
    const total = arranged.reduce((sum, [, weight]) => sum + weight, 0);
    let passed = 0;

    return {
      lines: arranged.slice(0, -1).map(([, weight]) => readQuantile(grassLushness, (passed += weight) / total)),
      names: arranged.map(([name]) => name),
      middle: arranged.indexOf(banded[0]),
      drifts: set.grass.slice(GRASS_BANDS).map(([name]) => name),
    };
  });

  for (let at = 0; at < count; at++) {
    const value = lushness[at];

    if (Number.isNaN(value)) {
      continue;
    }
    const set = sets[biomes[at]];

    if (value >= meadowLine && breakNoise[at] > MEADOW_BREAK) {
      setPart(at, 'meadow', pickBy(set.meadow, kindNoise[at]));
    } else if (bareness[at] > BARE_LINE) {
      setPart(at, 'dirt', pickBy(set.dirt, kindNoise[at]));
    } else {
      const tone = tones[biomes[at]];
      const band = tone.lines.filter((line) => value >= line).length;
      const towards = band === tone.middle ? (driftPick[at] < 0.5 ? -1 : 1) : Math.sign(tone.middle - band);
      const flecked = fleckNoise[at] < fleckLine ? band : Math.min(tone.names.length - 1, Math.max(0, band + towards));

      setPart(at, 'grass', tone.drifts.length && driftNoise[at] >= driftLine ? pickBy(tone.drifts, driftPick[at]) : tone.names[flecked]);
    }
  }
  mergeSpeckles({ width, height, types, parts }, (part) => part <= partIndex.dirt);

  const { labels, count: regionCount } = labelRegions(cliffs, width, height);
  const totals = Array.from({ length: regionCount + 1 }, () => ({ x: 0, y: 0, cells: 0, edge: false, biomes: new Map<number, number>() }));

  for (let at = 0; at < count; at++) {
    const label = labels[at];

    if (!label) {
      continue;
    }
    const x = at % width;
    const point = grid.toWorld(x, (at - x) / width);
    const total = totals[label];

    total.x += point[0];
    total.y += point[1];
    total.cells++;
    total.edge ||= cliffs[at] === MOUNTAIN_CLIFF && grid.getEdgeDistance(...point) < EDGE_CLIFF_BAND;
    total.biomes.set(biomes[at], (total.biomes.get(biomes[at]) ?? 0) + 1);
  }
  const regionTypes = totals.map((total) => {
    if (!total.cells) {
      return 0;
    }
    const biome = [...total.biomes].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
    const pool = sets[biome].cliff;
    const centre: WorldPoint = [total.x / total.cells, total.y / total.cells];
    const pick = sampleSymmetricNoise(anchors.getImages(...centre), (px, py) => getValueNoise(px, py, CLIFF_PICK_SCALE, seed ^ 0x3c1f));

    return toType(total.edge || pool.length < 2 ? pool[0] : pool[1 + Math.min(pool.length - 2, Math.floor(smoothstep(0.25, 0.75, pick) * (pool.length - 1)))]);
  });

  for (let at = 0; at < count; at++) {
    if (labels[at]) {
      types[at] = regionTypes[labels[at]];
    }
  }
  return { width, height, names, types, ranks: Uint8Array.from(parts, (part) => part + 1), parts, biomes };
};
