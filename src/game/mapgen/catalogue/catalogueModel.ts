import type { DrawBufferKind } from '../../../formats/map/mapCheck';

export const MAX_CATALOGUE_TEXTURES = 8000;
export const MAX_CATALOGUE_OBJECTS = 40000;

export const CATALOGUE_BIOMES = ['temperate', 'woodland', 'dry', 'alpine', 'snow', 'wasteland'] as const;

export type CatalogueBiome = (typeof CATALOGUE_BIOMES)[number];

export const TEXTURE_TYPES = [
  'grass',
  'meadow',
  'dirt',
  'path',
  'mud',
  'sand',
  'rock',
  'cliff',
  'snow',
  'ice',
  'ash',
  'forestFloor',
  'riverbed',
  'ford',
  'farmland',
  'paved',
  'special',
] as const;

export type TextureType = (typeof TEXTURE_TYPES)[number];

export const OBJECT_TYPES = [
  'tree',
  'shrub',
  'grass',
  'reed',
  'rock',
  'boulder',
  'cliffRock',
  'ruin',
  'prop',
  'waterLife',
  'sound',
  'effect',
  'bridge',
  'lair',
  'capture',
  'flag',
  'critter',
  'marker',
  'structure',
] as const;

export type ObjectType = (typeof OBJECT_TYPES)[number];

export const TEXTURE_SITUATIONS = ['nearWater', 'underWater', 'underForest', 'onPath', 'atBase', 'highGround'] as const;

export type TextureSituation = (typeof TEXTURE_SITUATIONS)[number];

export const OBJECT_SITUATIONS = ['waterEdge', 'inWater', 'ford', 'forest', 'forestEdge', 'cliffFoot', 'openField', 'nearPath', 'base'] as const;

export type ObjectSituation = (typeof OBJECT_SITUATIONS)[number];

export const CATALOGUE_SOURCES = ['user', 'override', 'ini', 'retail', 'colour', 'name'] as const;

export type CatalogueSource = (typeof CATALOGUE_SOURCES)[number];

export interface CatalogueEvidence {
  source: CatalogueSource;
  note: string;
}

export type ClimateRange = readonly [number, number];

export interface ClimateHint {
  temperature: ClimateRange;
  moisture: ClimateRange;
}

export interface ClusterHint {
  group: readonly [number, number];
  spacing: number;
}

interface CatalogueEntryBase {
  name: string;
  biomes: Partial<Record<CatalogueBiome, number>>;
  climate: ClimateHint;
  slope: readonly [number, number];
  weight: number;
  confidence: number;
  isUsable: boolean;
  evidence: CatalogueEvidence[];
}

export interface TextureEntry extends CatalogueEntryBase {
  kind: 'texture';
  type: TextureType;
  situations: TextureSituation[];
  family: string;
  colour?: readonly [number, number, number];
  tones?: readonly [readonly [number, number, number], readonly [number, number, number]];
}

export interface ObjectEntry extends CatalogueEntryBase {
  kind: 'object';
  type: ObjectType;
  subtype?: string;
  situations: ObjectSituation[];
  cluster?: ClusterHint;
  buffer?: DrawBufferKind;
  model?: string;
  isHarvestable: boolean;
}

export type CatalogueEntry = TextureEntry | ObjectEntry;

export const USABLE_CONFIDENCE = 0.5;

export const GENERATED_OBJECT_TYPES: ReadonlySet<ObjectType> = new Set<ObjectType>([
  'tree',
  'shrub',
  'grass',
  'reed',
  'rock',
  'boulder',
  'cliffRock',
  'ruin',
  'prop',
  'waterLife',
  'sound',
  'lair',
  'capture',
  'flag',
  'critter',
]);

export const BIOME_CLIMATES: Readonly<Record<CatalogueBiome, ClimateHint>> = {
  temperate: { temperature: [0.4, 0.65], moisture: [0.4, 0.7] },
  woodland: { temperature: [0.35, 0.65], moisture: [0.6, 1] },
  dry: { temperature: [0.55, 0.9], moisture: [0, 0.4] },
  alpine: { temperature: [0.15, 0.4], moisture: [0.3, 0.7] },
  snow: { temperature: [0, 0.2], moisture: [0.3, 0.8] },
  wasteland: { temperature: [0.6, 1], moisture: [0, 0.3] },
};

export const getClimateHint = (biomes: Partial<Record<CatalogueBiome, number>>): ClimateHint => {
  const best = Math.max(0, ...Object.values(biomes).map((weight) => weight ?? 0));
  const suited = CATALOGUE_BIOMES.filter((biome) => best > 0 && (biomes[biome] ?? 0) >= best / 2).map((biome) => BIOME_CLIMATES[biome]);

  if (!suited.length) {
    return { temperature: [0, 1], moisture: [0, 1] };
  }
  const span = (pick: (climate: ClimateHint) => ClimateRange): ClimateRange => [
    Math.min(...suited.map((climate) => pick(climate)[0])),
    Math.max(...suited.map((climate) => pick(climate)[1])),
  ];

  return { temperature: span((climate) => climate.temperature), moisture: span((climate) => climate.moisture) };
};

export const getBiomeScore = (entry: CatalogueEntry, biome: string | undefined): number =>
  biome === undefined ? entry.weight : entry.weight * ((entry.biomes as Record<string, number | undefined>)[biome] ?? 0);

export const getTextureFamily = (name: string): string => name.replace(/_?\d+[a-z]?$/i, '') || name;
