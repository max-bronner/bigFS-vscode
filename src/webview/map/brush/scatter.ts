import { createRandom, getFractalNoise, hashPoint } from '../../../game/mapgen/noise';
import type { Random } from '../../../game/mapgen/noise';
import { samplePoissonDisc } from '../../../game/mapgen/poisson';
import type { ScatterOptions, ScatterRow } from '../../../game/mapbrush/mapBrush';
import { getBrushWeight } from './brushCore';

export const SPATIAL_CELL = 32;

const CLUSTER_SCALE = 160;

const CANDIDATE_ATTEMPTS = 12;

const LEAST_CANDIDATE_SPACING = 2;

export interface SpacedObject {
  x: number;
  y: number;
  clearance: number;
  template: string;
  index: number | undefined;
  isRemoved: boolean;
}

export interface SpatialHash {
  readonly objects: readonly SpacedObject[];
  insert(object: Omit<SpacedObject, 'isRemoved'>): number;
  remove(slot: number): void;
  isClear(x: number, y: number, clearance: number): boolean;
  listWithin(x: number, y: number, radius: number): number[];
}

const toKey = (column: number, row: number) => (column + 32768) * 65536 + (row + 32768);

export const createSpatialHash = (): SpatialHash => {
  const cells = new Map<number, number[]>();
  const objects: SpacedObject[] = [];
  let widest = 0;

  const visit = (x: number, y: number, reach: number, each: (slot: number) => boolean | void) => {
    const x0 = Math.floor((x - reach) / SPATIAL_CELL);
    const x1 = Math.floor((x + reach) / SPATIAL_CELL);
    const y0 = Math.floor((y - reach) / SPATIAL_CELL);
    const y1 = Math.floor((y + reach) / SPATIAL_CELL);

    for (let row = y0; row <= y1; row++) {
      for (let column = x0; column <= x1; column++) {
        for (const slot of cells.get(toKey(column, row)) ?? []) {
          if (!objects[slot].isRemoved && each(slot) === false) {
            return;
          }
        }
      }
    }
  };

  return {
    objects,
    insert(object) {
      const slot = objects.length;
      const key = toKey(Math.floor(object.x / SPATIAL_CELL), Math.floor(object.y / SPATIAL_CELL));

      objects.push({ ...object, isRemoved: false });
      widest = Math.max(widest, object.clearance);
      const cell = cells.get(key);

      if (cell) {
        cell.push(slot);
      } else {
        cells.set(key, [slot]);
      }
      return slot;
    },
    remove(slot) {
      if (objects[slot]) {
        objects[slot].isRemoved = true;
      }
    },
    isClear(x, y, clearance) {
      let isClear = true;

      visit(x, y, clearance + widest, (slot) => {
        const other = objects[slot];
        const gap = clearance + other.clearance;

        if ((other.x - x) ** 2 + (other.y - y) ** 2 < gap * gap) {
          isClear = false;
          return false;
        }
        return true;
      });
      return isClear;
    },
    listWithin(x, y, radius) {
      const found: number[] = [];

      visit(x, y, radius, (slot) => {
        if ((objects[slot].x - x) ** 2 + (objects[slot].y - y) ** 2 <= radius * radius) {
          found.push(slot);
        }
      });
      return found;
    },
  };
};

export interface ScatterGround {
  getHeight(x: number, y: number): number | undefined;
  getSlope(x: number, y: number): number;
  isWet(x: number, y: number): boolean;
  isOnRoad(x: number, y: number): boolean;
  isReached?(x: number, y: number): boolean;
}

export interface ScatterPlacement {
  template: string;
  x: number;
  y: number;
  angle: number;
  scale: number;
}

export interface ScatterDab {
  centre: readonly [number, number];
  options: ScatterOptions;
  rows: readonly ScatterRow[];
  seed: number;
  clusterSeed: number;
  ground: ScatterGround;
  hash: SpatialHash;
  getClearance(template: string, scale: number): number;
  admit(template: string): string | undefined;
  maxCount: number;
  getBand?(x: number, y: number): number | undefined;
  bandDensity?: readonly number[];
}

export interface ScatterDabResult {
  placements: ScatterPlacement[];
  refusal?: string;
}

export const pickWeighted = <T extends { weight: number }>(rows: readonly T[], roll: number): T | undefined => {
  const total = rows.reduce((sum, row) => sum + Math.max(row.weight, 0), 0);
  let left = roll * total;

  for (const row of rows) {
    left -= Math.max(row.weight, 0);
    if (left < 0) {
      return row;
    }
  }
  return rows.at(-1);
};

export const getScatterAngle = (row: Pick<ScatterRow, 'rotation' | 'degrees'>, random: Random): number => {
  if (row.rotation === 'fixed') {
    return (row.degrees * Math.PI) / 180;
  }
  if (row.rotation === 'snap' && row.degrees > 0) {
    const steps = Math.max(1, Math.floor(360 / row.degrees));

    return (Math.floor(random.next() * steps) * row.degrees * Math.PI) / 180;
  }
  return random.next() * Math.PI * 2;
};

export const getScatterScale = (row: Pick<ScatterRow, 'scaleMin' | 'scaleMax'>, random: Random): number =>
  row.scaleMin === row.scaleMax ? row.scaleMin : Math.round((row.scaleMin + random.next() * (row.scaleMax - row.scaleMin)) * 100) / 100;

export const getScatterWeight = (distance: number, options: Pick<ScatterOptions, 'size' | 'edgeFalloff'>): number =>
  getBrushWeight(distance, { size: options.size, softEdge: options.edgeFalloff / 100, falloff: 'smooth' });

export const getExpectedCount = (options: Pick<ScatterOptions, 'size' | 'density' | 'edgeFalloff'>): number => {
  const rings = 32;
  let weighted = 0;

  for (let ring = 0; ring < rings; ring++) {
    const inner = (ring / rings) * options.size;
    const outer = ((ring + 1) / rings) * options.size;

    weighted += getScatterWeight((inner + outer) / 2, options) * Math.PI * (outer * outer - inner * inner);
  }
  return (weighted * options.density) / 10000;
};

export const getClusterFactor = (x: number, y: number, clustering: number, seed: number): number => {
  const share = clustering / 100;

  if (share <= 0) {
    return 1;
  }

  const noise = getFractalNoise(x, y, CLUSTER_SCALE, seed, 2);
  const t = Math.min(Math.max((noise - 0.35) / 0.3, 0), 1);

  return 1 - share + share * 2 * t * t * (3 - 2 * t);
};

export const isGroundAllowed = (x: number, y: number, options: ScatterOptions, ground: ScatterGround): boolean => {
  const height = ground.getHeight(x, y);

  return (
    height !== undefined &&
    (options.heightMin === undefined || height >= options.heightMin) &&
    (options.heightMax === undefined || height <= options.heightMax) &&
    ground.getSlope(x, y) <= options.slopeMax &&
    !(options.avoidWater && ground.isWet(x, y)) &&
    !(options.avoidRoads && ground.isOnRoad(x, y)) &&
    (ground.isReached?.(x, y) ?? true)
  );
};

export const getDabSeed = (strokeSeed: number, dab: number): number => hashPoint(dab, 0x5ca7, strokeSeed);

export const planScatterDab = (dab: ScatterDab): ScatterDabResult => {
  const { centre, options, rows, ground, hash, getBand } = dab;
  const placements: ScatterPlacement[] = [];
  const usable = rows.filter((row) => row.weight > 0);

  if (!usable.length || dab.maxCount <= 0) {
    return { placements };
  }

  const random = createRandom(dab.seed);
  const templates = new Set(usable.map((row) => row.template.toLowerCase()));
  const getDensityFactor = (band: number) => (dab.bandDensity?.[band] ?? 100) / 100;
  const weighPoint = (x: number, y: number) => {
    const weight = getScatterWeight(Math.hypot(x - centre[0], y - centre[1]), options);

    if (!getBand) {
      return weight;
    }

    const band = getBand(x, y);

    return band === undefined ? 0 : weight * getDensityFactor(band);
  };
  const present = hash
    .listWithin(centre[0], centre[1], options.size)
    .filter((slot) => templates.has(hash.objects[slot].template.toLowerCase()))
    .reduce((sum, slot) => sum + weighPoint(hash.objects[slot].x, hash.objects[slot].y), 0);
  let deficit = getBand ? 0 : getExpectedCount(options) - present;

  if (!getBand && deficit <= 0) {
    return { placements };
  }

  const densitySpacing = Math.sqrt(10000 / options.density) * 0.5;
  const spacing = Math.max(options.spacing > 0 ? Math.min(options.spacing, densitySpacing) : densitySpacing, LEAST_CANDIDATE_SPACING);
  const candidates = samplePoissonDisc({ centre, radius: options.size, spacing, attempts: CANDIDATE_ATTEMPTS }, random);
  const candidateDensity = candidates.length / (Math.PI * options.size * options.size);
  const share = Math.min(options.density / 10000 / Math.max(candidateDensity, 1e-9), 1);
  const rowsByBand = new Map<number, ScatterRow[]>();
  const listBandRows = (band: number) => {
    let found = rowsByBand.get(band);

    if (!found) {
      found = usable.filter((row) => row.band === undefined || row.band === band);
      rowsByBand.set(band, found);
    }
    return found;
  };

  if (getBand) {
    deficit = candidates.reduce((sum, [x, y]) => sum + share * weighPoint(x, y), 0) - present;
  }

  for (const [x, y] of candidates) {
    if (deficit <= 0 || placements.length >= dab.maxCount) {
      break;
    }

    const band = getBand?.(x, y);

    if (getBand && band === undefined) {
      continue;
    }

    const choices = band === undefined ? usable : listBandRows(band);
    const weight = getScatterWeight(Math.hypot(x - centre[0], y - centre[1]), options) * (band === undefined ? 1 : getDensityFactor(band));
    const chance = share * weight * getClusterFactor(x, y, options.clustering, dab.clusterSeed);
    const roll = random.next();

    if (!choices.length || roll >= chance || !isGroundAllowed(x, y, options, ground)) {
      continue;
    }

    const row = pickWeighted(choices, random.next())!;
    const scale = getScatterScale(row, random);
    const angle = getScatterAngle(row, random);
    const clearance = dab.getClearance(row.template, scale);

    if (!hash.isClear(x, y, clearance)) {
      continue;
    }

    const refusal = dab.admit(row.template);

    if (refusal) {
      return { placements, refusal };
    }
    hash.insert({ x, y, clearance, template: row.template, index: undefined });
    placements.push({ template: row.template, x, y, angle, scale });
    deficit -= weight;
  }
  return { placements };
};

export interface EraseDab {
  centre: readonly [number, number];
  options: Pick<ScatterOptions, 'size' | 'edgeFalloff'>;
  seed: number;
  hash: SpatialHash;
  isErasable(object: SpacedObject): boolean;
}

export const planScatterErase = (dab: EraseDab): number[] => {
  const { centre, options, hash } = dab;
  const random = createRandom(dab.seed);
  const erased: number[] = [];

  for (const slot of hash.listWithin(centre[0], centre[1], options.size).sort((a, b) => a - b)) {
    const object = hash.objects[slot];
    const weight = getScatterWeight(Math.hypot(object.x - centre[0], object.y - centre[1]), options);

    if (dab.isErasable(object) && random.next() < weight) {
      hash.remove(slot);
      erased.push(slot);
    }
  }
  return erased;
};
