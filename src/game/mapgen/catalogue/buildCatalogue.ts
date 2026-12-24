import { CATALOGUE_OVERRIDES, type CatalogueOverride } from './catalogueOverrides';
import { MAX_CATALOGUE_OBJECTS, MAX_CATALOGUE_TEXTURES, getBiomeScore, getClimateHint, type CatalogueEntry, type ObjectEntry, type ObjectSituation, type ObjectType, type TextureEntry, type TextureSituation, type TextureType } from './catalogueModel';
import { classifyObject } from './classifyObject';
import { classifyTexture } from './classifyTexture';
import type { TemplateFacts, TerrainFacts } from './readTemplateFacts';
import type { RetailUsage } from './surveyCatalogueUsage';

export interface Catalogue {
  textures: TextureEntry[];
  objects: ObjectEntry[];
}

export interface CatalogueInput {
  textures: readonly (TerrainFacts & Pick<TextureEntry, 'colour' | 'tones'>)[];
  templates: readonly TemplateFacts[];
  usage: RetailUsage;
}

export const applyOverride = <T extends CatalogueEntry>(entry: T, override: CatalogueOverride | undefined): T => {
  if (!override || override.kind !== entry.kind) {
    return entry;
  }
  const biomes = override.biomes ?? entry.biomes;
  const next = {
    ...entry,
    type: override.type ?? entry.type,
    subtype: override.subtype ?? (entry.kind === 'object' ? entry.subtype : undefined),
    biomes,
    climate: getClimateHint(biomes),
    situations: override.situations ?? entry.situations,
    confidence: Math.max(entry.confidence, 0.8),
    isUsable: override.isUsable ?? entry.isUsable,
    evidence: [{ source: 'override' as const, note: override.reason }, ...entry.evidence],
  };

  if (entry.kind === 'texture') {
    delete (next as Partial<ObjectEntry>).subtype;
  }
  return next as T;
};

export const buildCatalogue = (input: CatalogueInput, overrides: Readonly<Record<string, CatalogueOverride>> = CATALOGUE_OVERRIDES): Catalogue => {
  const textures = input.textures.slice(0, MAX_CATALOGUE_TEXTURES).map((terrain) => {
    const key = terrain.name.toLowerCase();

    return applyOverride(classifyTexture({ name: terrain.name, terrain, colour: terrain.colour, tones: terrain.tones, usage: input.usage.textures[key] }), overrides[key]);
  });
  const objects = input.templates.slice(0, MAX_CATALOGUE_OBJECTS).map((template) => {
    const key = template.name.toLowerCase();

    return applyOverride(classifyObject({ name: template.name, template, usage: input.usage.templates[key] }), overrides[key]);
  });

  return { textures, objects };
};

export interface CatalogueQuery<Type extends string, Situation extends string> {
  types?: readonly Type[];
  biome?: string;
  situation?: Situation;
  isAll?: boolean;
}

const query = <E extends CatalogueEntry>(entries: readonly E[], { types, biome, situation, isAll }: CatalogueQuery<string, string>): E[] =>
  entries
    .filter(
      (entry) =>
        (isAll || entry.isUsable) &&
        (!types || types.includes(entry.type)) &&
        (biome === undefined || ((entry.biomes as Record<string, number | undefined>)[biome] ?? 0) > 0) &&
        (situation === undefined || (entry.situations as string[]).includes(situation)),
    )
    .sort((a, b) => getBiomeScore(b, biome) - getBiomeScore(a, biome) || a.name.localeCompare(b.name));

export const queryTextures = (catalogue: Catalogue, request: CatalogueQuery<TextureType, TextureSituation>): TextureEntry[] => query(catalogue.textures, request);

export const queryObjects = (catalogue: Catalogue, request: CatalogueQuery<ObjectType, ObjectSituation>): ObjectEntry[] => query(catalogue.objects, request);
