import type { MapGround } from '../../../formats/map/mapGround';
import { HEIGHT_STEP, listGroundWater, type ShapedTerrain } from './shapedTerrain';
import { markImpassable, readShapedGround, walkOverDecks } from './markImpassable';
import { isPassable } from '../../../formats/map/mapGround';
import { findStandingCell, labelRegions } from '../../../formats/map/mapCheck';
import type { Place } from '../plan/planLayoutGraph';
import type { BridgePlan } from '../plan/planBridges';
import { measureChamfer, type PlanGrid } from '../plan/planGrid';
import { CELL_SIZE } from '../../../formats/map/mapGround';
import type { WorldPoint } from '../layoutAnchors';
import { forEachInDisc, forEachInRamp } from '../plan/planTerraces';
import { DEFAULT_TERRAIN_PLAN_SETTINGS } from './terrainPlanSettings';
import { alignFalls } from './shapeValleys';
import { validateTerrain, type TerrainValidation, type ValidationRules } from './validateTerrain';
import { carveHydrology, shapeRegionLakes, type CarvedHydrology } from './carveHydrology';
import { checkWater, type WaterCheck } from './checkWater';
import { erodeTerrain, type ErosionReport } from './erodeTerrain';
import { flowStreams, type StreamPlan } from './flowStreams';
import { floodSea } from './floodSea';
import type { ResolvedSettings } from '../generationSettings';
import { listFarmSpots, type FarmRoom } from './listFarmSpots';
import { planMap, type MapPlan, type PlanOptions } from '../plan/planMap';
import { checkStandingWater, outlineStandingWater } from './outlineStandingWater';
import { listCliffShores } from './listCliffShores';
import { pareSpikes } from './pareSpikes';
import { weatherCliffs } from './weatherCliffs';
import { raiseMountains } from './raiseMountains';
import { raiseSwells } from './raiseSwells';
import { sculptRegions, type SculptedTerrain } from './sculptRegions';
import { getStageSeed } from '../plan/stageSeeds';
import { listLayoutRoutes } from '../plan/planRoutes';
import { toPlainAnchors } from '../layoutAnchors';
import { floodSketchLakes } from '../sketch/sketchPlan';
import { l10n } from '../../../core/l10n';

export const DEFAULT_TERRAIN_RULES: ValidationRules = {
  castleRadius: 140,
  farmRadius: 300,
  claimCellSize: 20,
  minEdgeDistance: 30,
  heightVariation: 10,
};

export interface StageTimings {
  plan: number;
  sculpt: number;
  mountains: number;
  erosion: number;
  streams: number;
  water: number;
  passability: number;
}

export interface GeneratedTerrain {
  plan: MapPlan;
  sculpted: SculptedTerrain;
  heights: Float32Array;
  erosion: ErosionReport;
  streams: StreamPlan;
  hydrology: CarvedHydrology;
  waterCheck: WaterCheck;
  samples: Uint16Array;
  planes: Uint8Array;
  unreachable: number;
  ground: MapGround;
  validation: TerrainValidation;
  farmRoom: FarmRoom;
  candidate: number;
  timings: StageTimings;
  shaped: ShapedTerrain;
}

export interface TerrainOptions extends PlanOptions {
  markUnreachable?: boolean;
  erode?: boolean;
}

const POCKET_ROUNDS = 24;

export const MAX_CANDIDATES = 5;

export const generateTerrain = (settings: ResolvedSettings, rules: ValidationRules = DEFAULT_TERRAIN_RULES, options: TerrainOptions = {}): GeneratedTerrain => {
  let best: GeneratedTerrain | undefined;

  for (let candidate = options.candidate ?? 0; candidate <= (options.candidate ?? MAX_CANDIDATES); candidate++) {
    const terrain = generateCandidate(settings, rules, { ...options, candidate });
    const failures = (each: GeneratedTerrain) => each.validation.failures.length + each.plan.roles.failures.length;

    if (!best || failures(terrain) < failures(best)) {
      best = terrain;
    }
    if (!failures(best)) {
      break;
    }
  }
  return best!;
};

const generateCandidate = (settings: ResolvedSettings, rules: ValidationRules, options: TerrainOptions): GeneratedTerrain => {
  let clock = Date.now();
  const lap = () => {
    const now = Date.now();
    const spent = now - clock;

    clock = now;
    return spent;
  };
  const plan = planMap(settings, { castleRadius: rules.castleRadius, farmRadius: rules.farmRadius }, options);
  const timePlan = lap();
  const terrainSeed = getStageSeed(settings.seed, 'terrain');
  const sculpted = sculptRegions(plan, plan.layers.heights, plan.layers.layers, terrainSeed);
  const heights = Float32Array.from(sculpted.heights);
  const timeSculpt = lap();

  const mesas = settings.archetype.innerBarriers === 'mesas' ? findInnerBarriers(sculpted.wild, plan.grid) : undefined;

  const flat = raiseMountains(heights, { grid: plan.grid, anchors: plan.anchors, wild: sculpted.wild, level: settings.mountains, seed: terrainSeed, mesas });

  flat.forEach((value, at) => {
    if (value) {
      sculpted.wild[at] = 0;
      mesas![at] = 0;
    }
  });
  const swells = plan.sketch ? undefined : raiseSwells(plan, heights, sculpted.layers, terrainSeed);

  const timeMountains = lap();
  const kept = Uint8Array.from(plan.terraces.merged, (value, at) => value | (mesas?.[at] ?? 0));

  for (const ramp of plan.routes.ramps) {
    forEachInRamp(plan.grid, ramp, 30, (at) => (kept[at] = 1));
  }
  const erosion =
    options.erode === false
      ? { droplets: 0, masked: 0 }
      : erodeTerrain(heights, { grid: plan.grid, anchors: toPlainAnchors(plan.anchors), wild: sculpted.wild, kept, seed: getStageSeed(settings.seed, 'erosion') });
  const timeErosion = lap();
  const regionLakes = shapeRegionLakes(plan, getStageSeed(settings.seed, 'water'));

  floodSketchLakes(plan, regionLakes);
  const shore = floodSea(plan, getStageSeed(settings.seed, 'water'));

  alignFalls(plan, heights, shore);
  const streams = flowStreams({ plan, heights, layers: sculpted.layers, rimStyles: sculpted.rimStyles, lakeWet: regionLakes.wet, shore, seed: getStageSeed(settings.seed, 'water') });
  const timeStreams = lap();
  const hydrology = carveHydrology(plan, heights, streams, getStageSeed(settings.seed, 'water'), { regionLakes, rimStyles: sculpted.rimStyles, raised: swells?.raised });
  const timeWater = lap();
  let worn: Uint8Array | undefined;

  if (!plan.sketch) {
    const { width, height } = plan.grid;
    const banks = markBanks(plan.grid, hydrology);

    const fresh = { ...hydrology, seaWet: new Uint8Array(banks.length) };
    const inland = markBanks(plan.grid, fresh);
    const brims = markBanks(plan.grid, fresh, BRIM, BRIM);
    const isHeld = (at: number) => !!(hydrology.decks[at] || kept[at]);
    const isSummit = findSummit(heights, sculpted.wild, width);

    worn = weatherCliffs(heights, {
      width,
      height,
      cellSize: CELL_SIZE,
      isKept: (at) => !!banks[at] || isHeld(at),
      isUnbent: (at) => !!(inland[at] || sculpted.barriers[at]) || isHeld(at) || isSummit(at),
      seed: terrainSeed,
    });
    pareSpikes(heights, width, height, (at) => !!brims[at] || isHeld(at));
  }
  const waterCheck = checkWater({ grid: plan.grid, heights, water: hydrology.terraceWater, levels: plan.water.levels, ...hydrology.water, falls: hydrology.falls });
  const samples = Uint16Array.from(heights, (value) => Math.min(0xffff, Math.max(0, Math.round(value / HEIGHT_STEP))));

  const lips = hydrology.falls.map(({ flow, tiers: [top], upper }) => ({ point: top.lip, flow, surface: top.upper - 1, halfWidth: upper.halfWidth }));

  hydrology.water.standing = outlineStandingWater(hydrology.water.standing, Float32Array.from(samples, (sample) => sample * HEIGHT_STEP), plan.grid, hydrology.seaWet, lips);
  const seaBody = hydrology.water.standing.find((body) => body.kind === 'sea');
  const cliffShores = seaBody && listCliffShores(hydrology.seaWet, Float32Array.from(samples, (sample) => sample * HEIGHT_STEP), seaBody.height, plan.grid);
  const starts = settings.players ? plan.anchors.starts : [];
  const barriers = Uint8Array.from(sculpted.barriers, (value, at) => value | sculpted.wild[at] | (worn?.[at] ?? 0));
  const groundInput = { width: settings.width, height: settings.height, border: settings.border, samples, verticalScale: HEIGHT_STEP, water: listGroundWater(hydrology.water) };
  const origins = settings.players ? starts : plan.anchors.starts;
  const marked = markImpassable({ ...groundInput, barriers, origins, markUnreachable: options.markUnreachable, decks: hydrology.decks });
  const { planes } = marked;
  let { unreachable, ground, walked } = marked;

  for (let round = 0; options.markUnreachable !== false && round < POCKET_ROUNDS; round++) {
    const pockets = markRingPockets(walked, planes, settings.width, origins);

    if (!pockets) {
      break;
    }
    unreachable += pockets;
    ground = readShapedGround(groundInput, planes);
    walked = walkOverDecks(ground, hydrology.decks, settings.width);
  }
  const shaped = toShapedTerrain(plan, sculpted, barriers, hydrology, samples, planes, unreachable, ground, walked, rules);

  shaped.cliffShores = cliffShores;
  shaped.falls = hydrology.falls;
  shaped.river = hydrology.nature && { nature: hydrology.nature, seed: getStageSeed(settings.seed, 'water') };
  const validation = validateTerrain(shaped, rules);

  validation.failures.push(...checkBridgeLandings(walked, hydrology.terraceWater.bridges, origins), ...checkStandingWater(hydrology.water.standing));
  const unreachedPlaces = new Set(validation.unreachedPlaces);

  shaped.terraces.placeLayers = shaped.terraces.placeLayers.filter((_, at) => !unreachedPlaces.has(at));
  shaped.graph.places = shaped.graph.places.filter((_, at) => !unreachedPlaces.has(at));
  shaped.graph.routes = listLayoutRoutes(plan.grid, plan.graph, plan.roles, plan.layers, plan.routes, settings.chokes, shaped.graph.places);
  const { graph, roles, layers } = plan;
  const farmRoom = listFarmSpots({
    ground,
    rule: { minEdgeDistance: rules.minEdgeDistance, heightVariation: rules.heightVariation },
    starts,
    castleRadius: rules.castleRadius,
    farmRadius: rules.farmRadius,
    claimCellSize: rules.claimCellSize,
    players: settings.players,
    getRegion: ([x, y]) => {
      const [column, row] = plan.grid.toSample(x, y);
      const region = graph.labels[Math.round(row) * settings.width + Math.round(column)] ?? 0;

      return { region, layer: layers.layers[region], owner: roles.owners[region] };
    },
  });
  const timePassability = lap();

  return {
    plan,
    sculpted,
    heights,
    erosion,
    streams,
    hydrology,
    waterCheck,
    samples,
    planes,
    unreachable,
    ground,
    validation,
    farmRoom,
    shaped,
    candidate: options.candidate ?? 0,
    timings: { plan: timePlan, sculpt: timeSculpt, mountains: timeMountains, erosion: timeErosion, streams: timeStreams, water: timeWater, passability: timePassability },
  };
};

const SUMMIT_REACH = 4;

const findSummit = (heights: Float32Array, wild: Uint8Array, width: number): ((at: number) => boolean) => {
  const summit = heights.reduce((best, value, at) => (wild[at] && value > (heights[best] ?? -Infinity) ? at : best), -1);

  return (at) => summit >= 0 && Math.abs((at % width) - (summit % width)) <= SUMMIT_REACH && Math.abs(Math.floor(at / width) - Math.floor(summit / width)) <= SUMMIT_REACH;
};

const RIVER_BANK = 40;
const FALL_BANK = 60;
const BRIM = 12;
const LAKE_BANK = 3;
const SEA_BANK = 1;

const markBanks = (grid: PlanGrid, { water, falls, lakeWet, seaWet }: CarvedHydrology, riverBank = RIVER_BANK, fallBank = FALL_BANK): Uint8Array => {
  const { width, height } = grid;
  const toLake = measureChamfer(lakeWet, width, height, 1);
  const toSea = measureChamfer(seaWet, width, height, 1);
  const banks = Uint8Array.from(lakeWet, (_, at) => (toLake[at] <= LAKE_BANK || toSea[at] <= SEA_BANK ? 1 : 0));
  const mark = (point: WorldPoint, radius: number) => forEachInDisc(grid, point, radius, (at) => (banks[at] = 1));

  for (const { lines } of water.ribbons) {
    for (const { a, b } of lines) {
      mark([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], Math.hypot(b[0] - a[0], b[1] - a[1]) / 2 + riverBank);
    }
  }
  falls.forEach(({ tiers, upper }) => tiers.forEach(({ lip }) => mark(lip, upper.halfWidth + fallBank)));
  return banks;
};

const EDGE_BAND = 6;

export const findInnerBarriers = (wild: Uint8Array, grid: Pick<PlanGrid, 'width' | 'height' | 'border'>): Uint8Array => {
  const { width, height, border } = grid;
  const inner = new Uint8Array(wild.length);
  const seen = new Uint8Array(wild.length);
  const edge = border + EDGE_BAND;

  for (let first = 0; first < wild.length; first++) {
    if (!wild[first] || seen[first]) {
      continue;
    }
    const cluster = [first];
    let isInner = true;

    seen[first] = 1;
    for (let at = 0; at < cluster.length; at++) {
      const sample = cluster[at];
      const column = sample % width;
      const row = (sample - column) / width;

      if (column < edge || row < edge || column >= width - edge || row >= height - edge) {
        isInner = false;
      }
      for (const next of [column > 0 ? sample - 1 : -1, column < width - 1 ? sample + 1 : -1, row > 0 ? sample - width : -1, row < height - 1 ? sample + width : -1]) {
        if (next >= 0 && wild[next] && !seen[next]) {
          seen[next] = 1;
          cluster.push(next);
        }
      }
    }
    if (isInner) {
      for (const sample of cluster) {
        inner[sample] = 1;
      }
    }
  }
  return inner;
};

const LANDING_REACH = 20;

export const checkBridgeLandings = (walked: MapGround, bridges: readonly BridgePlan[], origins: readonly (readonly [number, number])[]): string[] => {
  if (!bridges.length) {
    return [];
  }
  const labels = labelRegions(walked);
  const home = origins.map(([x, y]) => findStandingCell(walked, x, y)).find((cell) => cell >= 0 && labels[cell]);
  const failures: string[] = [];

  for (const bridge of bridges) {
    for (const side of [-1, 1]) {
      const reach = bridge.model.rampEnd + LANDING_REACH;
      const x = bridge.point[0] + bridge.direction[0] * side * reach;
      const y = bridge.point[1] + bridge.direction[1] * side * reach;
      const cell = walked.getCell(x, y);

      if (cell < 0 || !isPassable(walked, cell) || (home !== undefined && labels[cell] !== labels[home])) {
        failures.push(l10n.t('The bridge at {0} lands at {1}, {2} on ground no start reaches', bridge.point.map(Math.round).join(', '), Math.round(x), Math.round(y)));
      }
    }
  }
  return failures;
};

const markRingPockets = (ground: MapGround, planes: Uint8Array, width: number, origins: readonly (readonly [number, number])[]): number => {
  const { columns, rows } = ground;
  const count = columns * rows;
  const open = new Uint8Array(count);

  for (let cell = 0; cell < count; cell++) {
    if (!isPassable(ground, cell)) {
      continue;
    }
    const column = cell % columns;
    const row = (cell - column) / columns;
    let isClear = true;

    for (let dy = -1; dy <= 1 && isClear; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const c = column + dx;
        const r = row + dy;

        if (c >= 0 && r >= 0 && c < columns && r < rows && planes[r * width + c]) {
          isClear = false;
          break;
        }
      }
    }
    open[cell] = isClear ? 1 : 0;
  }
  const reached = new Uint8Array(count);
  const queue: number[] = [];

  for (const [x, y] of origins) {
    const cell = findStandingCell(ground, x, y);

    if (cell >= 0 && open[cell] && !reached[cell]) {
      reached[cell] = 1;
      queue.push(cell);
    }
  }
  if (!queue.length) {
    return 0;
  }
  while (queue.length) {
    const cell = queue.pop()!;
    const column = cell % columns;
    const row = (cell - column) / columns;

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const c = column + dx;
        const r = row + dy;
        const next = r * columns + c;

        if (c >= 0 && r >= 0 && c < columns && r < rows && open[next] && !reached[next]) {
          reached[next] = 1;
          queue.push(next);
        }
      }
    }
  }
  let marked = 0;

  for (let cell = 0; cell < count; cell++) {
    if (open[cell] && !reached[cell]) {
      planes[Math.floor(cell / columns) * width + (cell % columns)] = 1;
      marked++;
    }
  }
  return marked;
};

const toShapedTerrain = (
  plan: MapPlan,
  sculpted: SculptedTerrain,
  barriers: Uint8Array,
  hydrology: CarvedHydrology,
  samples: Uint16Array,
  planes: Uint8Array,
  unreachable: number,
  ground: MapGround,
  walked: MapGround,
  rules: ValidationRules,
): ShapedTerrain => {
  const { settings, anchors, routes, water } = plan;
  const starts = settings.players ? anchors.starts : [];
  const places: Place[] = [...starts.map((point, owner): Place => ({ kind: 'start', point, radius: rules.castleRadius + 40, owner })), ...plan.sites];

  return {
    settings: {
      ...DEFAULT_TERRAIN_PLAN_SETTINGS,
      width: settings.width,
      height: settings.height,
      border: settings.border,
      players: settings.players,
      layout: settings.layout,
      symmetry: settings.symmetry,
      seed: getStageSeed(settings.seed, 'paint'),
      biomes: ['temperate'],
      water: water.seas.length ? 'coast' : water.lakes.length ? 'lakes' : 'none',
      forests: settings.archetype.forests?.level ?? DEFAULT_TERRAIN_PLAN_SETTINGS.forests,
      denseWoods: settings.archetype.forests?.denseWoods ?? DEFAULT_TERRAIN_PLAN_SETTINGS.denseWoods,
      hasRiver: water.courses.some(({ kind }) => kind === 'river'),
      layers: settings.layers,
      mountains: settings.mountains,
      crossingKind: settings.crossingKind,
    },
    rules,
    graph: {
      anchors: { ...anchors, starts: [...starts] },
      farms: sculpted.farms,
      zoneRadius: rules.castleRadius + 40,
      places,
      routes: [],
      water: { courses: hydrology.terraceWater.courses, lakes: [] },
    },
    terraces: {
      layerHeights: water.levels,
      placeLayers: places.map((place) => {
        const [column, row] = plan.grid.toSample(...place.point);

        return (sculpted.layers[Math.round(row) * settings.width + Math.round(column)] ?? 0) + 1;
      }),
      layers: Uint8Array.from(sculpted.layers, (layer) => layer + 1),
      ramps: routes.ramps.map((ramp) => ({ ...ramp, lower: ramp.lower + 1 })),
      keepout: new Uint8Array(samples.length),
      water: hydrology.terraceWater,
    },
    barriers: { elevation: new Float32Array(samples.length), footprint: barriers },
    water: hydrology.water,
    samples,
    planes,
    unreachable,
    ground,
    walked,
    hasNaturalDetails: true,
    hasRouteTrails: settings.trails,
    sea: hydrology.seaWet,
    sketch: plan.sketch,
  };
};
