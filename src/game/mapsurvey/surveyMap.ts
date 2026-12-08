import { WADE_DEPTH } from '../../formats/map/mapGround';
import { findHardSeams } from '../mapdebug/findHardSeams';
import type { MapBlendTiles } from '../../formats/map/mapBlendTiles';
import { measureBottlenecks } from './measureBottlenecks';
import { measureLayers, measureRamps, type SurveyLayer, type SurveyRamp } from './measureTerraces';
import { measureWood, type SurveyWood } from './measureWood';
import { measureBiomes, type SurveyBiomes } from './measureBiomes';
import { measurePatches, type SurveyPatches } from './measurePatches';
import { measurePaths, type SurveyPaths } from './measurePaths';
import { measureRims, type SurveyRims } from './measureRims';
import { labelMask, readSurveyGround, type SurveyGround, type SurveyGroundInput } from './surveyGround';

export type SurveyCategory = 'tree' | 'deadwood' | 'undergrowth' | 'rock' | 'ruin' | 'structure' | 'critter' | 'water' | 'effect' | 'meta' | 'other';

const EDGE_BAND = 6;

const HIGH_GROUND = 30;

const TEXTURE_WINDOW = 8;

const CROSSING_BANK = 400;

export interface SurveyObject {
  template: string;
  x: number;
  y: number;
}

export interface SurveyMapInput extends SurveyGroundInput {
  textures?: Pick<MapBlendTiles, 'tiles' | 'blends' | 'extraBlends' | 'textureClasses' | 'cliffRecords'> & Partial<Pick<MapBlendTiles, 'cliffs' | 'blendRecords'>>;
  objects: readonly SurveyObject[];
  riverCount: number;
  waveCount: number;
  riverWidths?: readonly number[];
  riverLength?: number;
  fordSegments?: number;
  waterLooks?: readonly string[];
  isHarvestable?(template: string): boolean;
}

export interface MapSurvey {
  playCells: number;
  layers: SurveyLayer[];
  layerSteps: number[];
  ramps: SurveyRamp[];
  rampsPerStep: number[];
  bottlenecks: number[];
  heights: {
    reachedP5: number;
    reachedP50: number;
    reachedP95: number;
    mountainAbove: number;
  };
  slopes: {
    flat: number;
    cliff: number;
    reachedP99: number;
  };
  passability: {
    impassable: number;
    edgeBand: number;
    highGround: number;
    unreachable: number;
    unreachableCells: number;
  };
  textures?: {
    classes: number;
    used: number;
    perWindow: number;
    blended: number;
    extraBlended: number;
    cliffClasses: string[];
    cliffShare: number;
    cliffSlope: number;
    cliffRecords: number;
    hardEdges?: number;
    patches: SurveyPatches;
  };
  water: {
    wet: number;
    deep: number;
    levels: number[];
    standing: number;
    rivers: number;
    waves: number;
    riverWidth?: number;
    fordSegments: number;
    crossings: number;
    crossingDepth?: number;
    waterfalls: number;
    foamPerKm?: number;
  };
  waterLooks: number;
  paths: SurveyPaths;
  rims: SurveyRims;
  biomes?: SurveyBiomes;
  treesNamed: number;
  treesPer1000: number;
  wood: SurveyWood;
  density: Partial<Record<SurveyCategory, number>>;
}

const getPercentile = (values: readonly number[], share: number): number => {
  const sorted = [...values].sort((a, b) => a - b);

  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] : NaN;
};

const round = (value: number, places = 3) => Math.round(value * 10 ** places) / 10 ** places;

const EXPANSION = /flag|outpost|inn|signal|economyplot|camp/i;

export const getSurveyCategory = (template: string): SurveyCategory => {
  const name = template.toLowerCase();

  if (/waypoint|roadpoint|^road|ambient.?sound|soundemitter|amb_|sound/.test(name)) {
    return 'meta';
  }
  if (/fish|duck|swan|frog|crane|heron|lily|waterfall|rapids|splash|mist|foam|wake|ripple/.test(name)) {
    return 'water';
  }
  if (/bird|crow|deer|rabbit|squirrel|butterfl|firefl|critter|sheep|cow|pig|chicken|boar|fox|rat\b|eagle|hawk|gull|owl|insect|bugs|moth|wander/.test(name)) {
    return 'critter';
  }
  if (/fx|emitter|smoke|fire|particle|fog|glow|dust|steam|ember|torch/.test(name)) {
    return 'effect';
  }
  if (/stump|log|fallen|deadtree|dead_tree|treedead|treefall/.test(name)) {
    return 'deadwood';
  }
  if (/tree|pine|oak|birch|willow|fir\b|mallorn|spruce|elm|cedar|palm|beech|cypress|aspen|maple/.test(name)) {
    return 'tree';
  }
  if (/shrub|bush|grass|fern|reed|cattail|flower|weed|thistle|plant|heather|bramble|ivy|vine|moss|hedge|cactus|mushroom/.test(name)) {
    return 'undergrowth';
  }
  if (/rock|stone|boulder|cliff|crag|pebble|outcrop|monolith|menhir|cairn/.test(name)) {
    return 'rock';
  }
  if (/ruin|rubble|statue|pillar|column|arch|wall|tower|broken|debris|skeleton|bone|skull|grave|tomb|barrow|wreck/.test(name)) {
    return 'ruin';
  }
  if (/flag|outpost|signal|camp|economyplot|lair|cave|forge|inn\b|house|hut|farm|well\b|bridge|gate|fort/.test(name)) {
    return 'structure';
  }
  return 'other';
};

const countCrossings = (ground: SurveyGround): { count: number; depth?: number } => {
  const { columns, rows, passable, depth } = ground;
  const count = passable.length;
  const dry = new Uint8Array(count);
  const wade = new Uint8Array(count);

  for (let cell = 0; cell < count; cell++) {
    if (passable[cell]) {
      if (depth[cell] <= 0) {
        dry[cell] = 1;
      } else if (depth[cell] <= WADE_DEPTH) {
        wade[cell] = 1;
      }
    }
  }
  const banks = labelMask(dry, columns, rows);
  const fords = labelMask(wade, columns, rows);
  const joined = new Map<number, Set<number>>();

  for (let cell = 0; cell < count; cell++) {
    if (!wade[cell]) {
      continue;
    }
    const x = cell % columns;

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const next = cell + dy * columns + dx;
        const bank = next >= 0 && next < count && Math.abs((next % columns) - x) <= 1 ? banks.labels[next] : 0;

        if (bank && banks.sizes[bank] >= CROSSING_BANK) {
          const set = joined.get(fords.labels[cell]) ?? new Set<number>();

          set.add(bank);
          joined.set(fords.labels[cell], set);
        }
      }
    }
  }
  const crossing = new Set([...joined].filter(([, set]) => set.size >= 2).map(([label]) => label));
  const depths: number[] = [];

  for (let cell = 0; cell < count; cell++) {
    if (wade[cell] && crossing.has(fords.labels[cell])) {
      depths.push(depth[cell]);
    }
  }
  return { count: crossing.size, depth: depths.length ? round(getPercentile(depths, 0.5), 1) : undefined };
};

export const surveyMap = (input: SurveyMapInput): MapSurvey => {
  const ground = readSurveyGround(input);
  const { columns, rows, border, playable, playCount, inPlay, cellHeight, slope, impassable, depth, reached } = ground;
  const count = inPlay.length;
  const share = (value: number) => round(value / Math.max(1, playCount));
  const reachedHeights: number[] = [];
  const reachedSlopes: number[] = [];
  let flat = 0;
  let cliff = 0;
  let impassableCount = 0;
  let wet = 0;
  let deep = 0;
  let passableCount = 0;
  let mountainTop = -Infinity;

  for (let cell = 0; cell < count; cell++) {
    if (!inPlay[cell]) {
      continue;
    }
    flat += slope[cell] < 0.1 ? 1 : 0;
    cliff += slope[cell] > 0.98 ? 1 : 0;
    impassableCount += impassable[cell];
    wet += depth[cell] > 0 ? 1 : 0;
    deep += depth[cell] > WADE_DEPTH ? 1 : 0;
    passableCount += ground.passable[cell];
    if (reached[cell]) {
      reachedHeights.push(cellHeight[cell]);
      reachedSlopes.push(slope[cell]);
    } else if (depth[cell] <= WADE_DEPTH) {
      mountainTop = Math.max(mountainTop, cellHeight[cell]);
    }
  }
  const reachedP50 = getPercentile(reachedHeights, 0.5);
  const reachedP95 = getPercentile(reachedHeights, 0.95);
  let edgeCount = 0;
  let edgeImpassable = 0;
  let highCount = 0;
  let highImpassable = 0;

  for (let cell = 0; cell < count; cell++) {
    if (!inPlay[cell]) {
      continue;
    }
    const x = (cell % columns) - border;
    const y = Math.floor(cell / columns) - border;

    if (Math.min(x, y, playable[0] - 1 - x, playable[1] - 1 - y) < EDGE_BAND) {
      edgeCount++;
      edgeImpassable += impassable[cell];
    }
    if (cellHeight[cell] > reachedP95 + HIGH_GROUND) {
      highCount++;
      highImpassable += impassable[cell];
    }
  }

  const layers = measureLayers(ground);
  const ramps = measureRamps(ground, layers);
  const layerSteps = layers.slice(1).map((layer, at) => Math.round(layer.height - layers[at].height));

  const objects = input.objects.map((object) => ({ ...object, category: getSurveyCategory(object.template) }));
  const isHarvestable = input.isHarvestable;
  const trees = objects
    .filter((object) => (isHarvestable ? isHarvestable(object.template) : object.category === 'tree'))
    .map(({ x, y }): [number, number] => [x, y]);
  const density: Partial<Record<SurveyCategory, number>> = {};

  for (const object of objects) {
    density[object.category] = (density[object.category] ?? 0) + 1;
  }
  for (const key of Object.keys(density) as SurveyCategory[]) {
    density[key] = round((density[key]! / Math.max(1, playCount)) * 1000, 2);
  }

  const unreachableCells = passableCount - ground.reachedCount;
  const paths = measurePaths(ground, {
    trees,
    expansions: objects.filter((object) => object.category === 'structure' && EXPANSION.test(object.template)).map(({ x, y }): [number, number] => [x, y]),
  });
  const surveyedTextures = input.textures && surveyTextures(input.textures, ground, input.width);
  const crossings = countCrossings(ground);

  return {
    playCells: playCount,
    layers,
    layerSteps,
    ramps,
    rampsPerStep: layerSteps.map((_, at) => ramps.filter((ramp) => ramp.low === layers[at].height).length),
    bottlenecks: measureBottlenecks(ground),
    heights: {
      reachedP5: round(getPercentile(reachedHeights, 0.05), 1),
      reachedP50: round(reachedP50, 1),
      reachedP95: round(reachedP95, 1),
      mountainAbove: Number.isFinite(mountainTop) ? round(mountainTop - reachedP50, 1) : 0,
    },
    slopes: { flat: share(flat), cliff: share(cliff), reachedP99: round(getPercentile(reachedSlopes, 0.99)) },
    passability: {
      impassable: share(impassableCount),
      edgeBand: round(edgeImpassable / Math.max(1, edgeCount)),
      highGround: highCount ? round(highImpassable / highCount) : 1,
      unreachable: share(unreachableCells),
      unreachableCells,
    },
    textures: surveyedTextures?.summary,
    water: {
      wet: share(wet),
      deep: share(deep),
      levels: [...new Set(input.water.filter((body) => !body.isRiver).map((body) => Math.round(body.height)))].sort((a, b) => a - b),
      standing: input.water.filter((body) => !body.isRiver).length,
      rivers: input.riverCount,
      waves: input.waveCount,
      riverWidth: input.riverWidths?.length ? round(getPercentile(input.riverWidths, 0.5), 0) : undefined,
      fordSegments: input.fordSegments ?? 0,
      crossings: crossings.count,
      crossingDepth: crossings.depth,
      waterfalls: objects.filter((object) => /waterfall/i.test(object.template)).length,
      foamPerKm: input.riverLength ? round(objects.filter((object) => /^WaterRipple(Spawn|s)$/i.test(object.template)).length / (input.riverLength / 1000), 1) : undefined,
    },
    waterLooks: new Set(input.waterLooks ?? []).size,
    paths,
    rims: measureRims(ground, layers),
    biomes: surveyedTextures && measureBiomes(ground, surveyedTextures.cellClass, input.textures!.textureClasses.map((each) => each.name)),
    treesNamed: objects.filter((object) => object.category === 'tree').length,
    treesPer1000: round((trees.length / Math.max(1, playCount)) * 1000, 2),
    wood: measureWood(trees, input.starts),
    density,
  };

  function surveyTextures(
    textures: NonNullable<SurveyMapInput['textures']>,
    surveyed: SurveyGround,
    width: number,
  ): { summary: NonNullable<MapSurvey['textures']>; cellClass: Int16Array } {
    const classes = textures.textureClasses;
    const classOf = (tile: number) => {
      const index = tile >> 2;

      return classes.findIndex((each) => index >= each.firstTile && index < each.firstTile + each.tileCount);
    };
    const cellClass = new Int16Array(count).fill(-1);
    const used = new Set<number>();
    let blended = 0;
    let extraBlended = 0;
    let cliffCells = 0;
    let cliffSlope = 0;
    const isCliffClass = classes.map((each) => /cliff/i.test(each.name));

    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < columns; x++) {
        const cell = y * columns + x;
        const sample = y * width + x;
        const kind = classOf(textures.tiles[sample] ?? 0);

        cellClass[cell] = kind;
        if (!surveyed.inPlay[cell] || kind < 0) {
          continue;
        }
        used.add(kind);
        blended += textures.blends[sample] ? 1 : 0;
        extraBlended += textures.extraBlends[sample] ? 1 : 0;
        if (isCliffClass[kind]) {
          cliffCells++;
          cliffSlope += slope[cell];
        }
      }
    }
    let windows = 0;
    let distinct = 0;

    for (let y = 0; y + TEXTURE_WINDOW <= rows; y += TEXTURE_WINDOW) {
      for (let x = 0; x + TEXTURE_WINDOW <= columns; x += TEXTURE_WINDOW) {
        if (!surveyed.inPlay[y * columns + x]) {
          continue;
        }
        const seen = new Set<number>();

        for (let dy = 0; dy < TEXTURE_WINDOW; dy++) {
          for (let dx = 0; dx < TEXTURE_WINDOW; dx++) {
            seen.add(cellClass[(y + dy) * columns + x + dx]);
          }
        }
        distinct += seen.size;
        windows++;
      }
    }
    const summary = {
      classes: classes.length,
      used: used.size,
      perWindow: round(distinct / Math.max(1, windows), 1),
      blended: share(blended),
      extraBlended: share(extraBlended),
      cliffClasses: classes.filter((_, at) => isCliffClass[at] && used.has(at)).map((each) => each.name),
      cliffShare: share(cliffCells),
      cliffSlope: cliffCells ? round(cliffSlope / cliffCells) : 0,
      cliffRecords: textures.cliffRecords.length,
      hardEdges:
        textures.cliffs && textures.blendRecords
          ? findHardSeams(input, { ...textures, cliffs: textures.cliffs, blendRecords: textures.blendRecords }).edgeCount
          : undefined,
      patches: measurePatches(surveyed, cellClass, (kind) => isCliffClass[kind]),
    };

    return { summary, cellClass };
  }
};
