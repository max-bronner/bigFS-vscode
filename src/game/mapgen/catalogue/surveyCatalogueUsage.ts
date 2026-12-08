import type { SurveyGround } from '../../mapsurvey/surveyGround';
import type { SurveyMapInput } from '../../mapsurvey/surveyMap';
import { CATALOGUE_BIOMES, type CatalogueBiome } from './catalogueModel';

export const SLOPE_BINS = [0.1, 0.35, 0.98] as const;

const BASE_REACH = 450;

const GROUP_LINK = 60;

const SHORE_CELLS = 3;

const CLIFF_FOOT_CELLS = 3;

const FORD_DEPTH = 8;

const MAX_SPACINGS = 400;

export interface TextureTally {
  cells: number;
  slope: [number, number, number, number];
  wet: number;
  shore: number;
  underTree: number;
  base: number;
  high: number;
  ford: number;
}

export interface TemplateTally {
  count: number;
  inWater: number;
  waterEdge: number;
  ford: number;
  cliffFoot: number;
  forest: number;
  forestEdge: number;
  base: number;
  open: number;
  slope: number;
  under: Record<string, number>;
  spacings: number[];
  groups: number[];
}

export interface MapUsage {
  biome: CatalogueBiome;
  ground: MapGround;
  textures: Record<string, TextureTally>;
  templates: Record<string, TemplateTally>;
}

export interface GroundFacts {
  classType(name: string): string | undefined;
  regions(name: string): readonly string[];
  colour(name: string): readonly [number, number, number] | undefined;
}

const WASTE_REGIONS = new Set(['mordor', 'dead_marshes']);

const WOOD_REGIONS = new Set(['fangorn_forest', 'misc_woodland', 'rivendell']);

export const labelMapBiome = (features: MapGround): CatalogueBiome => {
  const { snow, waste, wood, colour, treesPer1000 } = features;

  if (snow >= 0.3) {
    return 'snow';
  }
  if (snow >= 0.01) {
    return 'alpine';
  }
  const [red, green, blue] = colour;
  const light = (red + green + blue) / 3;
  const spread = Math.max(red, green, blue) - Math.min(red, green, blue);

  if ((waste >= WASTE_SHARE || (light < GREY_LIGHT && spread < GREY_SPREAD)) && treesPer1000 < DARK_WOOD_TREES) {
    return 'wasteland';
  }
  if (red > green * DRY_RED_OVER_GREEN) {
    return 'dry';
  }
  return wood >= WOODLAND_SHARE || (treesPer1000 >= WOODLAND_TREES && wood >= WOODLAND_SHARE / 2) ? 'woodland' : 'temperate';
};

const WASTE_SHARE = 0.35;

const DARK_WOOD_TREES = 3.2;

const GREY_LIGHT = 80;

const GREY_SPREAD = 16;

const DRY_RED_OVER_GREEN = 1.11;

const WOODLAND_SHARE = 0.55;

const WOODLAND_TREES = 5.5;

export interface MapGround {
  snow: number;
  waste: number;
  wood: number;
  colour: [number, number, number];
  treesPer1000: number;
}

export const measureMapGround = (shares: ReadonlyMap<string, number>, facts: GroundFacts, treesPer1000: number): MapGround => {
  let snow = 0;
  let waste = 0;
  let wood = 0;
  let ground = 0;
  let coloured = 0;
  const mean = [0, 0, 0];

  for (const [name, share] of shares) {
    const type = facts.classType(name) ?? '';
    const regions = facts.regions(name);
    const lower = name.toLowerCase();

    if (type === 'snow' || /snow|ice/.test(lower)) {
      snow += share;
    }
    if (type === 'cliff' || type === 'rock' || /cliff|rock/.test(lower)) {
      continue;
    }
    const colour = facts.colour(name);

    ground += share;
    waste += regions.length && regions.every((region) => WASTE_REGIONS.has(region)) ? share : 0;
    wood += regions.some((region) => WOOD_REGIONS.has(region)) ? share : 0;
    if (colour) {
      coloured += share;
      colour.forEach((channel, at) => (mean[at] += channel * share));
    }
  }
  return {
    snow,
    waste: ground ? waste / ground : 0,
    wood: ground ? wood / ground : 0,
    colour: mean.map((channel) => Math.round(channel / Math.max(coloured, 1e-6))) as [number, number, number],
    treesPer1000,
  };
};

const measureDistance = (mask: Uint8Array, columns: number, rows: number, cap: number): Uint8Array => {
  const distance = new Uint8Array(mask.length).fill(cap);
  let frontier: number[] = [];

  mask.forEach((value, cell) => {
    if (value) {
      distance[cell] = 0;
      frontier.push(cell);
    }
  });
  for (let step = 1; step < cap && frontier.length; step++) {
    const next: number[] = [];

    for (const cell of frontier) {
      const x = cell % columns;
      const y = (cell - x) / columns;

      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          const at = ny * columns + nx;

          if (nx >= 0 && ny >= 0 && nx < columns && ny < rows && distance[at] > step) {
            distance[at] = step;
            next.push(at);
          }
        }
      }
    }
    frontier = next;
  }
  return distance;
};

const createBuckets = (points: readonly (readonly [number, number])[], size: number) => {
  const buckets = new Map<string, number[]>();

  points.forEach(([x, y], at) => {
    const key = `${Math.floor(x / size)},${Math.floor(y / size)}`;

    (buckets.get(key) ?? buckets.set(key, []).get(key)!).push(at);
  });
  return (x: number, y: number, reach: number): number[] => {
    const found: number[] = [];
    const span = Math.ceil(reach / size);
    const [bx, by] = [Math.floor(x / size), Math.floor(y / size)];

    for (let dy = -span; dy <= span; dy++) {
      for (let dx = -span; dx <= span; dx++) {
        for (const at of buckets.get(`${bx + dx},${by + dy}`) ?? []) {
          if (Math.hypot(points[at][0] - x, points[at][1] - y) <= reach) {
            found.push(at);
          }
        }
      }
    }
    return found;
  };
};

export const surveyCatalogueUsage = (input: SurveyMapInput, ground: SurveyGround, facts: GroundFacts, isTree: (template: string) => boolean): MapUsage => {
  const { columns, rows, inPlay, slope, depth, waterKind, cellHeight } = ground;
  const count = columns * rows;
  const textures = input.textures;
  const classes = textures?.textureClasses ?? [];
  const cellClass = new Int16Array(count).fill(-1);

  if (textures) {
    const byTile: number[] = [];

    classes.forEach((each, at) => {
      for (let tile = each.firstTile; tile < each.firstTile + each.tileCount && tile < 1 << 14; tile++) {
        byTile[tile] = at;
      }
    });
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < columns; x++) {
        cellClass[y * columns + x] = byTile[(textures.tiles[y * input.width + x] ?? 0) >> 2] ?? -1;
      }
    }
  }

  const wet = new Uint8Array(count);
  const cliff = new Uint8Array(count);

  for (let cell = 0; cell < count; cell++) {
    wet[cell] = depth[cell] > 0 ? 1 : 0;
    cliff[cell] = slope[cell] >= SLOPE_BINS[2] && !wet[cell] ? 1 : 0;
  }
  const toWater = measureDistance(wet, columns, rows, SHORE_CELLS + 1);
  const toCliff = measureDistance(cliff, columns, rows, CLIFF_FOOT_CELLS + 1);
  const heights = [...cellHeight.filter((_, cell) => ground.reached[cell])].sort((a, b) => a - b);
  const highLine = (heights[Math.floor(heights.length * 0.95)] ?? Infinity) + 20;
  const isNearStart = (x: number, y: number) => input.starts.some(([sx, sy]) => Math.hypot(sx - x, sy - y) <= BASE_REACH);

  const objects = input.objects.filter((object) => ground.getCell(object.x, object.y) >= 0);
  const trees = objects.filter((object) => isTree(object.template)).map((object): [number, number] => [object.x, object.y]);
  const treesNear = createBuckets(trees, 100);
  const treeCells = new Uint8Array(count);

  for (const [x, y] of trees) {
    const cell = ground.getCell(x, y);
    const cx = cell % columns;
    const cy = (cell - cx) / columns;

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (cx + dx >= 0 && cy + dy >= 0 && cx + dx < columns && cy + dy < rows) {
          treeCells[(cy + dy) * columns + cx + dx] = 1;
        }
      }
    }
  }

  const textureTallies: Record<string, TextureTally> = {};
  let playCells = 0;
  const shares = new Map<string, number>();

  for (let cell = 0; cell < count; cell++) {
    const kind = cellClass[cell];

    if (!inPlay[cell] || kind < 0) {
      continue;
    }
    const name = classes[kind].name;
    const tally = (textureTallies[name] ??= { cells: 0, slope: [0, 0, 0, 0], wet: 0, shore: 0, underTree: 0, base: 0, high: 0, ford: 0 });
    const [x, y] = ground.getCentre(cell);
    const bin = SLOPE_BINS.findIndex((bound) => slope[cell] < bound);

    playCells++;
    tally.cells++;
    tally.slope[bin < 0 ? 3 : bin]++;
    tally.wet += wet[cell];
    tally.shore += !wet[cell] && toWater[cell] <= SHORE_CELLS ? 1 : 0;
    tally.underTree += treeCells[cell];
    tally.base += isNearStart(x, y) ? 1 : 0;
    tally.high += cellHeight[cell] >= highLine ? 1 : 0;
    tally.ford += wet[cell] && (waterKind[cell] & 2) !== 0 && depth[cell] <= FORD_DEPTH ? 1 : 0;
  }
  for (const [name, tally] of Object.entries(textureTallies)) {
    shares.set(name, tally.cells / Math.max(1, playCells));
  }

  const byTemplate = new Map<string, (readonly [number, number])[]>();

  for (const object of objects) {
    (byTemplate.get(object.template) ?? byTemplate.set(object.template, []).get(object.template)!).push([object.x, object.y]);
  }

  const templateTallies: Record<string, TemplateTally> = {};

  for (const [template, points] of byTemplate) {
    const near = createBuckets(points, 100);
    const tally: TemplateTally = {
      count: points.length,
      inWater: 0,
      waterEdge: 0,
      ford: 0,
      cliffFoot: 0,
      forest: 0,
      forestEdge: 0,
      base: 0,
      open: 0,
      slope: 0,
      under: {},
      spacings: [],
      groups: [],
    };
    const isOwnTree = isTree(template);

    points.forEach(([x, y]) => {
      const cell = ground.getCell(x, y);
      const kind = cellClass[cell];
      const treesAround = treesNear(x, y, 80).length - (isOwnTree ? 1 : 0);
      const treesWider = treesNear(x, y, 160).length - (isOwnTree ? 1 : 0);
      const situations = {
        inWater: wet[cell] === 1,
        ford: wet[cell] === 1 && (waterKind[cell] & 2) !== 0 && depth[cell] <= FORD_DEPTH,
        waterEdge: !wet[cell] && toWater[cell] <= SHORE_CELLS,
        cliffFoot: !cliff[cell] && toCliff[cell] <= CLIFF_FOOT_CELLS,
        forest: treesAround >= 4,
        forestEdge: treesAround < 4 && treesWider >= 3,
        base: isNearStart(x, y),
      };

      tally.inWater += situations.inWater ? 1 : 0;
      tally.ford += situations.ford ? 1 : 0;
      tally.waterEdge += situations.waterEdge ? 1 : 0;
      tally.cliffFoot += situations.cliffFoot ? 1 : 0;
      tally.forest += situations.forest ? 1 : 0;
      tally.forestEdge += situations.forestEdge ? 1 : 0;
      tally.base += situations.base ? 1 : 0;
      tally.open += Object.values(situations).some(Boolean) ? 0 : 1;
      tally.slope += slope[cell];
      if (kind >= 0) {
        tally.under[classes[kind].name] = (tally.under[classes[kind].name] ?? 0) + 1;
      }
    });

    const group = new Int32Array(points.length).map((_, at) => at);
    const find = (at: number): number => (group[at] === at ? at : (group[at] = find(group[at])));

    points.forEach(([x, y], at) => {
      let nearest = Infinity;

      for (const other of near(x, y, 400)) {
        if (other === at) {
          continue;
        }
        const distance = Math.hypot(points[other][0] - x, points[other][1] - y);

        nearest = Math.min(nearest, distance);
        if (distance <= GROUP_LINK) {
          group[find(other)] = find(at);
        }
      }
      if (Number.isFinite(nearest) && tally.spacings.length < MAX_SPACINGS) {
        tally.spacings.push(Math.round(nearest));
      }
    });

    const sizes = new Map<number, number>();

    points.forEach((_, at) => sizes.set(find(at), (sizes.get(find(at)) ?? 0) + 1));
    tally.groups = [...sizes.values()];
    templateTallies[template] = tally;
  }

  const measured = measureMapGround(shares, facts, (trees.length / Math.max(1, ground.playCount)) * 1000);

  return {
    biome: labelMapBiome(measured),
    ground: measured,
    textures: textureTallies,
    templates: templateTallies,
  };
};

export interface TextureUsage {
  maps: number;
  biomes: number[];
  slope: number[];
  wet: number;
  shore: number;
  underTree: number;
  base: number;
  high: number;
  ford: number;
  frequency: number[];
}

export interface TemplateUsage {
  maps: number;
  count: number;
  biomes: number[];
  frequency: number[];
  inWater: number;
  waterEdge: number;
  ford: number;
  cliffFoot: number;
  forest: number;
  forestEdge: number;
  base: number;
  open: number;
  slope: number;
  under: [string, number][];
  spacing?: number;
  group: [number, number];
}

export interface RetailUsage {
  maps: number[];
  textures: Record<string, TextureUsage>;
  templates: Record<string, TemplateUsage>;
}

const round = (value: number, places = 3): number => Number(value.toFixed(places));

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);

  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
};

export const mergeCatalogueUsage = (maps: readonly MapUsage[]): RetailUsage => {
  const biomeIndex = (biome: CatalogueBiome) => CATALOGUE_BIOMES.indexOf(biome);
  const mapsPerBiome = CATALOGUE_BIOMES.map((biome) => maps.filter((map) => map.biome === biome).length);
  const cellsPerBiome = CATALOGUE_BIOMES.map(() => 0);
  const objectsPerBiome = CATALOGUE_BIOMES.map(() => 0);
  const textureSums = new Map<string, { maps: number; byBiome: number[]; tally: TextureTally }>();
  const templateSums = new Map<string, { maps: number; byBiome: number[]; tally: TemplateTally }>();

  for (const map of maps) {
    const at = biomeIndex(map.biome);

    for (const [name, tally] of Object.entries(map.textures)) {
      const key = name.toLowerCase();
      const sum = textureSums.get(key) ?? { maps: 0, byBiome: CATALOGUE_BIOMES.map(() => 0), tally: { cells: 0, slope: [0, 0, 0, 0], wet: 0, shore: 0, underTree: 0, base: 0, high: 0, ford: 0 } };

      sum.maps++;
      sum.byBiome[at] += tally.cells;
      cellsPerBiome[at] += tally.cells;
      sum.tally.cells += tally.cells;
      tally.slope.forEach((cells, bin) => (sum.tally.slope[bin] += cells));
      for (const field of ['wet', 'shore', 'underTree', 'base', 'high', 'ford'] as const) {
        sum.tally[field] += tally[field];
      }
      textureSums.set(key, sum);
    }
    for (const [name, tally] of Object.entries(map.templates)) {
      const key = name.toLowerCase();
      const sum = templateSums.get(key) ?? {
        maps: 0,
        byBiome: CATALOGUE_BIOMES.map(() => 0),
        tally: { count: 0, inWater: 0, waterEdge: 0, ford: 0, cliffFoot: 0, forest: 0, forestEdge: 0, base: 0, open: 0, slope: 0, under: {}, spacings: [], groups: [] },
      };

      sum.maps++;
      sum.byBiome[at] += tally.count;
      objectsPerBiome[at] += tally.count;
      for (const field of ['count', 'inWater', 'waterEdge', 'ford', 'cliffFoot', 'forest', 'forestEdge', 'base', 'open', 'slope'] as const) {
        sum.tally[field] += tally[field];
      }
      for (const [under, placed] of Object.entries(tally.under)) {
        sum.tally.under[under.toLowerCase()] = (sum.tally.under[under.toLowerCase()] ?? 0) + placed;
      }
      sum.tally.spacings.push(...tally.spacings.slice(0, MAX_SPACINGS - sum.tally.spacings.length));
      sum.tally.groups.push(...tally.groups);
      templateSums.set(key, sum);
    }
  }

  const textures: Record<string, TextureUsage> = {};

  for (const [key, { maps: on, byBiome, tally }] of [...textureSums].sort(([a], [b]) => a.localeCompare(b))) {
    const cells = Math.max(1, tally.cells);

    textures[key] = {
      maps: on,
      biomes: byBiome.map((value) => round(value / cells)),
      slope: tally.slope.map((value) => round(value / cells)),
      wet: round(tally.wet / cells),
      shore: round(tally.shore / cells),
      underTree: round(tally.underTree / cells),
      base: round(tally.base / cells),
      high: round(tally.high / cells),
      ford: round(tally.ford / cells),
      frequency: byBiome.map((value, at) => round(value / Math.max(1, cellsPerBiome[at]), 4)),
    };
  }

  const templates: Record<string, TemplateUsage> = {};

  for (const [key, { maps: on, byBiome, tally }] of [...templateSums].sort(([a], [b]) => a.localeCompare(b))) {
    const placed = Math.max(1, tally.count);
    const groups = [...tally.groups].sort((a, b) => a - b);

    templates[key] = {
      maps: on,
      count: tally.count,
      biomes: byBiome.map((value) => round(value / placed)),
      frequency: byBiome.map((value, at) => round((value / Math.max(1, objectsPerBiome[at])) * 1000, 2)),
      inWater: round(tally.inWater / placed),
      waterEdge: round(tally.waterEdge / placed),
      ford: round(tally.ford / placed),
      cliffFoot: round(tally.cliffFoot / placed),
      forest: round(tally.forest / placed),
      forestEdge: round(tally.forestEdge / placed),
      base: round(tally.base / placed),
      open: round(tally.open / placed),
      slope: round(tally.slope / placed),
      under: Object.entries(tally.under)
        .sort(([, a], [, b]) => b - a)
        .slice(0, 3)
        .map(([name, value]): [string, number] => [name, round(value / placed, 2)]),
      spacing: tally.spacings.length ? median(tally.spacings) : undefined,
      group: [median(groups), groups[Math.floor(groups.length * 0.9)] ?? 1],
    };
  }
  return { maps: mapsPerBiome, textures, templates };
};

export type TextureUsageRow = readonly number[];

export type TemplateUsageRow = readonly (number | string)[];

export const toTextureRow = (usage: TextureUsage): number[] => [
  usage.maps,
  ...usage.biomes,
  ...usage.slope,
  usage.wet,
  usage.shore,
  usage.underTree,
  usage.base,
  usage.high,
  usage.ford,
  ...usage.frequency,
];

export const toTemplateRow = (usage: TemplateUsage): (number | string)[] => [
  usage.maps,
  usage.count,
  ...usage.biomes,
  ...usage.frequency,
  usage.inWater,
  usage.waterEdge,
  usage.ford,
  usage.cliffFoot,
  usage.forest,
  usage.forestEdge,
  usage.base,
  usage.open,
  usage.slope,
  usage.spacing ?? -1,
  ...usage.group,
  ...(usage.under[0] ?? ['', 0]),
];

const BIOME_COUNT = CATALOGUE_BIOMES.length;

export const fromTextureRow = (row: TextureUsageRow): TextureUsage | undefined => {
  if (row.length < 11 + 2 * BIOME_COUNT) {
    return undefined;
  }
  const at = (index: number) => Number(row[index]) || 0;
  const slice = (from: number, length: number) => Array.from({ length }, (_, index) => at(from + index));
  const after = 1 + BIOME_COUNT + 4;

  return {
    maps: at(0),
    biomes: slice(1, BIOME_COUNT),
    slope: slice(1 + BIOME_COUNT, 4),
    wet: at(after),
    shore: at(after + 1),
    underTree: at(after + 2),
    base: at(after + 3),
    high: at(after + 4),
    ford: at(after + 5),
    frequency: slice(after + 6, BIOME_COUNT),
  };
};

export const fromTemplateRow = (row: TemplateUsageRow): TemplateUsage | undefined => {
  if (row.length < 16 + 2 * BIOME_COUNT) {
    return undefined;
  }
  const at = (index: number) => Number(row[index]) || 0;
  const slice = (from: number, length: number) => Array.from({ length }, (_, index) => at(from + index));
  const after = 2 + 2 * BIOME_COUNT;
  const spacing = at(after + 9);
  const under = row[after + 12];

  return {
    maps: at(0),
    count: at(1),
    biomes: slice(2, BIOME_COUNT),
    frequency: slice(2 + BIOME_COUNT, BIOME_COUNT),
    inWater: at(after),
    waterEdge: at(after + 1),
    ford: at(after + 2),
    cliffFoot: at(after + 3),
    forest: at(after + 4),
    forestEdge: at(after + 5),
    base: at(after + 6),
    open: at(after + 7),
    slope: at(after + 8),
    spacing: spacing >= 0 ? spacing : undefined,
    group: [at(after + 10), at(after + 11)],
    under: typeof under === 'string' && under ? [[under, at(after + 13)]] : [],
  };
};
