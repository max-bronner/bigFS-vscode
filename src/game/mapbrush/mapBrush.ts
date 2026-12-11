import { l10n } from '../../core/l10n';
import { isRecord } from '../../core/isRecord';

export type ScatterRotation = 'random' | 'snap' | 'fixed';

export interface ScatterRow {
  template: string;
  weight: number;
  rotation: ScatterRotation;
  degrees: number;
  scaleMin: number;
  scaleMax: number;
  band?: number;
}

export interface ScatterOptions {
  size: number;
  density: number;
  spacing: number;
  slopeMax: number;
  heightMin: number | undefined;
  heightMax: number | undefined;
  avoidWater: boolean;
  avoidRoads: boolean;
  avoidFootprints: boolean;
  clustering: number;
  edgeFalloff: number;
}

export type BrushEdge = 'hard' | 'soft' | 'noise';

export type BrushMerge = 'mixed' | 'outwards' | 'inwards';

export type BrushTextureCondition = 'slopeAbove' | 'heightBelow' | 'heightAbove';

export interface BrushTexture {
  name: string;
  weight: number;
  condition?: BrushTextureCondition;
  value?: number;
  band?: number;
}

export type BandMode = 'radial' | 'path';

export interface BrushBands {
  mode: BandMode;
  edges: number[];
  ragged: number;
  density: number[];
}

export interface BrushTexturePart {
  textures: BrushTexture[];
  edge: BrushEdge;
  merge?: BrushMerge;
  radiusScale: number;
}

export interface MapBrush {
  name: string;
  rows: ScatterRow[];
  options: ScatterOptions;
  texture?: BrushTexturePart;
  bands?: BrushBands;
}

export const SCATTER_BOUNDS = {
  size: { min: 5, max: 200 },
  density: { min: 0.1, max: 100 },
  spacing: { min: 0, max: 200 },
  slopeMax: { min: 0, max: 90 },
  height: { min: -1000, max: 5000 },
  weight: { min: 1, max: 100 },
  degrees: { min: 0, max: 360 },
  scale: { min: 0.1, max: 10 },
  percent: { min: 0, max: 100 },
  slope: { min: 0, max: 90 },
  radiusScale: { min: 0.5, max: 2 },
  bandEdge: { min: 0.05, max: 1 },
  bandDensity: { min: 0, max: 400 },
} as const;

export const MAP_BRUSH_VERSION = 3;

export const MAX_BRUSH_BANDS = 6;

export const RAGGED_REACH = 0.2;

export const DEFAULT_BRUSH_BANDS: Readonly<BrushBands> = { mode: 'path', edges: [0.5, 1], ragged: 0, density: [100, 100] };

export const MAX_BRUSH_TEXTURES = 8;

export const DEFAULT_TEXTURE_PART: Readonly<Omit<BrushTexturePart, 'textures'>> = { edge: 'noise', radiusScale: 1.2 };

export const MAX_MAP_BRUSHES = 200;
export const MAX_BRUSH_ROWS = 64;
export const MAX_BRUSH_NAME = 80;
const MAX_TEMPLATE_NAME = 255;
export const MAX_BRUSH_TEXT = 1024 * 1024;

export const DEFAULT_SCATTER_OPTIONS: Readonly<ScatterOptions> = {
  size: 60,
  density: 6,
  spacing: 12,
  slopeMax: 30,
  heightMin: undefined,
  heightMax: undefined,
  avoidWater: true,
  avoidRoads: true,
  avoidFootprints: true,
  clustering: 0,
  edgeFalloff: 50,
};

const NATURAL_SORTINGS = new Set(['shrubbery', 'misc_natural']);
const STRUCTURE_SORTING = 'structure';

export const createScatterRow = (template: string, sorting?: string): ScatterRow => {
  const key = sorting?.toLowerCase();

  if (key && NATURAL_SORTINGS.has(key)) {
    return { template, weight: 50, rotation: 'random', degrees: 90, scaleMin: 0.85, scaleMax: 1.15 };
  }
  return { template, weight: 50, rotation: key === STRUCTURE_SORTING ? 'snap' : 'random', degrees: 90, scaleMin: 1, scaleMax: 1 };
};

const UNLAID_SORTINGS = new Set(['AUDIO', 'SYSTEM']);

export const isBrushSorting = (sorting: string | undefined): boolean => !UNLAID_SORTINGS.has(sorting?.toUpperCase() ?? '');

export const getNewTextureWeight = (textures: number): number => (textures ? 50 : 100);

const EXPORT_KEY = 'bigfsMapBrushes';

const readNumber = (value: unknown, bounds: { min: number; max: number }, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(value, bounds.min), bounds.max) : fallback;

const readOptionalNumber = (value: unknown, bounds: { min: number; max: number }): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(value, bounds.min), bounds.max) : undefined;

const readBoolean = (value: unknown, fallback: boolean): boolean => (typeof value === 'boolean' ? value : fallback);

export const readScatterOptions = (value: unknown): ScatterOptions => {
  const raw = isRecord(value) ? value : {};
  const defaults = DEFAULT_SCATTER_OPTIONS;
  let heightMin = readOptionalNumber(raw.heightMin, SCATTER_BOUNDS.height);
  let heightMax = readOptionalNumber(raw.heightMax, SCATTER_BOUNDS.height);

  if (heightMin !== undefined && heightMax !== undefined && heightMin > heightMax) {
    [heightMin, heightMax] = [heightMax, heightMin];
  }
  return {
    size: readNumber(raw.size, SCATTER_BOUNDS.size, defaults.size),
    density: readNumber(raw.density, SCATTER_BOUNDS.density, defaults.density),
    spacing: readNumber(raw.spacing, SCATTER_BOUNDS.spacing, defaults.spacing),
    slopeMax: readNumber(raw.slopeMax, SCATTER_BOUNDS.slopeMax, defaults.slopeMax),
    heightMin,
    heightMax,
    avoidWater: readBoolean(raw.avoidWater, defaults.avoidWater),
    avoidRoads: readBoolean(raw.avoidRoads, defaults.avoidRoads),
    avoidFootprints: readBoolean(raw.avoidFootprints, defaults.avoidFootprints),
    clustering: readNumber(raw.clustering, SCATTER_BOUNDS.percent, defaults.clustering),
    edgeFalloff: readNumber(raw.edgeFalloff, SCATTER_BOUNDS.percent, defaults.edgeFalloff),
  };
};

const isTemplateName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= MAX_TEMPLATE_NAME && !/[\x00-\x1f\x7f]/.test(value);

const isTerrainName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.trim().length <= MAX_TEMPLATE_NAME && !/[\x00-\x20\x7f]/.test(value.trim());

const CONDITIONS: readonly BrushTextureCondition[] = ['slopeAbove', 'heightBelow', 'heightAbove'];

const readBand = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < MAX_BRUSH_BANDS ? value : undefined;

const LEAST_BAND_WIDTH = SCATTER_BOUNDS.bandEdge.min;

export const readBrushBands = (value: unknown, name: string): { bands: BrushBands | undefined } | { error: string } => {
  if (value === undefined || value === null) {
    return { bands: undefined };
  }
  if (!isRecord(value) || !Array.isArray(value.edges) || !value.edges.length || value.edges.length > MAX_BRUSH_BANDS) {
    return { error: l10n.t('Map brush {0}: bands hold a list of 1 to {1} edges', name, MAX_BRUSH_BANDS) };
  }

  const raw = value.edges as unknown[];

  if (!raw.every((edge) => typeof edge === 'number' && Number.isFinite(edge))) {
    return { error: l10n.t('Map brush {0}: each band edge is a number, a share of the radius', name) };
  }

  const density = Array.isArray(value.density) ? (value.density as unknown[]) : [];
  const sorted = (raw as number[])
    .map((edge, at) => ({ edge: Math.round(readNumber(edge, SCATTER_BOUNDS.bandEdge, 1) * 100) / 100, density: density[at] }))
    .sort((a, b) => a.edge - b.edge);
  const kept: typeof sorted = [];

  for (const each of sorted) {
    if (each.edge - (kept.at(-1)?.edge ?? 0) >= LEAST_BAND_WIDTH - 1e-9) {
      kept.push(each);
    }
  }
  kept[kept.length - 1].edge = 1;
  return {
    bands: {
      mode: value.mode === 'radial' ? 'radial' : 'path',
      edges: kept.map((each) => each.edge),
      ragged: Math.round(readNumber(value.ragged, SCATTER_BOUNDS.percent, 0)),
      density: kept.map((each) => Math.round(readNumber(each.density, SCATTER_BOUNDS.bandDensity, 100))),
    },
  };
};

export const readTexturePart = (value: unknown, name: string): { texture: BrushTexturePart | undefined } | { error: string } => {
  if (value === undefined || value === null) {
    return { texture: undefined };
  }
  if (!isRecord(value) || !Array.isArray(value.textures) || value.textures.length > MAX_BRUSH_TEXTURES) {
    return { error: l10n.t('Map brush {0}: texture holds a list of up to {1} textures', name, MAX_BRUSH_TEXTURES) };
  }

  const textures: BrushTexture[] = [];

  for (const raw of value.textures as unknown[]) {
    if (!isRecord(raw) || !isTerrainName(raw.name)) {
      return { error: l10n.t('Map brush {0}: each texture names a terrain type, one word', name) };
    }

    const condition = CONDITIONS.find((each) => each === raw.condition);
    const texture: BrushTexture = { name: raw.name.trim(), weight: Math.round(readNumber(raw.weight, SCATTER_BOUNDS.weight, 50)) };

    if (condition) {
      texture.condition = condition;
      texture.value = readNumber(raw.value, condition === 'slopeAbove' ? SCATTER_BOUNDS.slope : SCATTER_BOUNDS.height, condition === 'slopeAbove' ? 30 : 0);
    }

    const band = readBand(raw.band);

    if (band !== undefined) {
      texture.band = band;
    }
    textures.push(texture);
  }
  if (!textures.length) {
    return { texture: undefined };
  }
  return {
    texture: {
      textures,
      edge: value.edge === 'hard' || value.edge === 'soft' || value.edge === 'noise' ? value.edge : DEFAULT_TEXTURE_PART.edge,
      ...((value.merge === 'outwards' || value.merge === 'inwards') && { merge: value.merge }),
      radiusScale: Math.round(readNumber(value.radiusScale, SCATTER_BOUNDS.radiusScale, DEFAULT_TEXTURE_PART.radiusScale) * 100) / 100,
    },
  };
};

export const toStoredBrush = (mapBrush: MapBrush): MapBrush & { version: number } => ({ version: MAP_BRUSH_VERSION, ...mapBrush });

export const readMapBrush = (value: unknown): { mapBrush: MapBrush } | { error: string } => {
  if (!isRecord(value)) {
    return { error: l10n.t('A map brush is a JSON object') };
  }

  const name = typeof value.name === 'string' ? value.name.trim() : '';

  if (!name || name.length > MAX_BRUSH_NAME || /[\x00-\x1f\x7f]/.test(name)) {
    return { error: l10n.t('A map brush\'s name is 1 to {0} printable characters', MAX_BRUSH_NAME) };
  }
  if (!Array.isArray(value.rows) || value.rows.length > MAX_BRUSH_ROWS) {
    return { error: l10n.t('Map brush {0}: rows is a list of up to {1} templates', name, MAX_BRUSH_ROWS) };
  }

  const rows: ScatterRow[] = [];

  for (const raw of value.rows as unknown[]) {
    if (!isRecord(raw) || !isTemplateName(raw.template)) {
      return { error: l10n.t('Map brush {0}: each row names a template', name) };
    }

    const scaleMin = readNumber(raw.scaleMin, SCATTER_BOUNDS.scale, 1);
    const scaleMax = readNumber(raw.scaleMax, SCATTER_BOUNDS.scale, scaleMin);
    const band = readBand(raw.band);

    rows.push({
      template: raw.template.trim(),
      weight: Math.round(readNumber(raw.weight, SCATTER_BOUNDS.weight, 50)),
      rotation: raw.rotation === 'snap' || raw.rotation === 'fixed' ? raw.rotation : 'random',
      degrees: readNumber(raw.degrees, SCATTER_BOUNDS.degrees, 90),
      scaleMin: Math.min(scaleMin, scaleMax),
      scaleMax: Math.max(scaleMin, scaleMax),
      ...(band !== undefined && { band }),
    });
  }
  const texture = readTexturePart(value.texture, name);

  if ('error' in texture) {
    return texture;
  }

  const bands = readBrushBands(value.bands, name);

  if ('error' in bands) {
    return bands;
  }

  const count = bands.bands?.edges.length ?? 0;
  const dropStrayBand = <T extends { band?: number }>(entry: T): T => {
    if (entry.band === undefined || entry.band < count) {
      return entry;
    }

    const copy = { ...entry };

    delete copy.band;
    return copy;
  };

  return {
    mapBrush: {
      name,
      rows: rows.map(dropStrayBand),
      options: readScatterOptions(value.options),
      ...(texture.texture && { texture: { ...texture.texture, textures: texture.texture.textures.map(dropStrayBand) } }),
      ...(bands.bands && { bands: bands.bands }),
    },
  };
};

export const readMapBrushes = (value: unknown): { brushes: MapBrush[] } | { error: string } => {
  const listed = isRecord(value) ? (Array.isArray(value.brushes) ? value.brushes : Array.isArray(value.palettes) ? value.palettes : undefined) : undefined;
  const list = Array.isArray(value) ? value : (listed ?? (isRecord(value) ? [value] : undefined));

  if (!list) {
    return { error: l10n.t('Map brush JSON is a map brush, a list of them, or an export of bigFS') };
  }
  if (list.length > MAX_MAP_BRUSHES) {
    return { error: l10n.t('Up to {0} map brushes are read at once', MAX_MAP_BRUSHES) };
  }

  const brushes: MapBrush[] = [];

  for (const each of list as unknown[]) {
    const read = readMapBrush(each);

    if ('error' in read) {
      return read;
    }
    brushes.push(read.mapBrush);
  }
  return { brushes };
};

export const parseMapBrushes = (text: string): { brushes: MapBrush[] } | { error: string } => {
  if (text.length > MAX_BRUSH_TEXT) {
    return { error: l10n.t('Map brush JSON is read up to {0} KB', MAX_BRUSH_TEXT / 1024) };
  }
  try {
    return readMapBrushes(JSON.parse(text));
  } catch {
    return { error: l10n.t('This file is not JSON') };
  }
};

export const formatMapBrushes = (brushes: readonly MapBrush[]): string =>
  `${JSON.stringify({ [EXPORT_KEY]: MAP_BRUSH_VERSION, brushes: brushes.map(toStoredBrush) }, (_, value: unknown) => (value === undefined ? null : value), 2)}\n`;

export const makeUniqueBrushName = (name: string, brushes: readonly MapBrush[]): string => {
  const taken = new Set(brushes.map((mapBrush) => mapBrush.name.toLowerCase()));
  const base = name.slice(0, MAX_BRUSH_NAME - 4).trim() || 'Map brush';

  if (!taken.has(base.toLowerCase())) {
    return base;
  }
  for (let number = 2; ; number++) {
    const candidate = `${base} ${number}`;

    if (!taken.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
};
