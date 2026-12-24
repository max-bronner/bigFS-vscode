import * as vscode from 'vscode';
import { buildMapInWorker } from '../../node/buildMapInWorker';
import { buildRequestedMap, type MapBuildRequest } from '../../game/mapgen/buildRequestedMap';
import { getMapStringKey } from '../../formats/map/mapStrings';
import { BIOME_CHOICE_IDS } from '../../game/mapgen/biomeChoices';
import type { Catalogue } from '../../game/mapgen/catalogue/buildCatalogue';
import type { GeneratedMap, GeneratorBudget, GeneratorRules } from '../../game/mapgen/generatorBackend';
import { DEFAULT_GENERATOR_RULES } from '../../game/mapgen/generatorRules';
import { PANEL_GENERATOR, type PanelSettings } from '../../game/mapgen/panelGenerator';
import { getCatalogueFacts, listObjectTemplates, resolveObjectSets, type ResolvedObjectSets } from '../../game/mapgen/world/objectSets';
import { getWorldBudget } from '../../game/mapgen/world/populateWorld';
import { resolveClassWidth, type TerrainTextureSources } from '../../game/terrain/resolveClassWidth';
import { settings } from '../../platform/settings';
import { classifyTemplates, listSkirmishFactions, readFactionSides, readObjectLimits, readRuleFacts, type MapCheckFactSources } from './mapCheckFacts';

export const PRESETS_KEY = 'bigfs.map.generatorPresets';

export interface MapGeneratorSources {
  terrain: TerrainTextureSources;
  facts: MapCheckFactSources;
  listTerrainTypes(): string[];
  readCatalogue?(): Promise<Catalogue>;
}

let workerScript: string | undefined;

export const provideMapBuildWorker = (script: string | undefined): void => {
  workerScript = script;
};

export const readGeneratorRules = async (facts: MapCheckFactSources): Promise<{ rules: GeneratorRules; note: string }> => {
  const read = await readRuleFacts(facts).catch(() => undefined);
  const farmRadius = Math.max(0, ...(read?.farms ?? []).map((farm) => farm.radius).filter((radius) => radius > 0 && radius <= 2000));
  const rules: GeneratorRules = {
    castleRadius: read?.castle?.radius ?? DEFAULT_GENERATOR_RULES.castleRadius,
    farmRadius: farmRadius || DEFAULT_GENERATOR_RULES.farmRadius,
    claimCellSize: read?.claimCellSize ?? DEFAULT_GENERATOR_RULES.claimCellSize,
    minEdgeDistance: read?.minEdgeDistance ?? DEFAULT_GENERATOR_RULES.minEdgeDistance,
    heightVariation: read?.heightVariation ?? DEFAULT_GENERATOR_RULES.heightVariation,
  };

  return {
    rules,
    note: vscode.l10n.t('Castle radius {0}{1}, farm radius {2}{3}', rules.castleRadius, read?.castle ? ` (${read.castle.template})` : vscode.l10n.t(' (no INI, shipped value)'), rules.farmRadius, farmRadius ? '' : vscode.l10n.t(' (shipped value)')),
  };
};

const readTemplateField = (lines: readonly string[], field: string): string | undefined => {
  const pattern = new RegExp(`^\\s*${field}\\s*=\\s*(\\S+)`, 'i');

  for (const line of lines) {
    const match = pattern.exec(line.replace(/(;|\/\/).*$/, ''));

    if (match) {
      return match[1];
    }
  }
  return undefined;
};

export const readWorldObjects = async (facts: Pick<MapCheckFactSources, 'readObject' | 'findMacro'>, catalogue?: Catalogue): Promise<ResolvedObjectSets> => {
  if (catalogue) {
    return resolveObjectSets(BIOME_CHOICE_IDS, getCatalogueFacts(catalogue), catalogue);
  }
  const read = new Map<string, string[]>();

  for (const template of listObjectTemplates()) {
    const lines = await facts.readObject(template).catch(() => undefined);

    if (lines) {
      read.set(template.toLowerCase(), lines);
    }
  }

  const { buffered } = await classifyTemplates([...read.keys()], facts);
  const byTemplate = new Map(buffered.map((entry) => [entry.template, entry]));

  return resolveObjectSets(BIOME_CHOICE_IDS, (template) => {
    const key = template.toLowerCase();
    const lines = read.get(key);
    const found = byTemplate.get(key);

    return lines ? { buffer: found?.kind, model: found?.model ?? key, isHarvestable: /^yes$/i.test(readTemplateField(lines, 'IsHarvestable') ?? '') } : undefined;
  }, catalogue);
};

export const readWorldBudget = (): GeneratorBudget => getWorldBudget(readObjectLimits(settings.mapObjectLimits.get()));

export const generateMap = async (
  settings: PanelSettings,
  name: string,
  rules: GeneratorRules,
  objects: ResolvedObjectSets,
  catalogue: Catalogue | undefined,
  sources: MapGeneratorSources,
  signal?: AbortSignal,
): Promise<GeneratedMap> => {
  const types = sources.listTerrainTypes();
  const known = new Set(types.map((type) => type.toLowerCase()));

  if (!types.length) {
    throw new Error(vscode.l10n.t('No terrain.ini Terrain types are indexed. Add a game install to bigFS to paint the ground'));
  }
  const classWidths = new Map<string, number>();

  for (const type of PANEL_GENERATOR.listTerrainTypes(settings, catalogue)) {
    const width = known.has(type.toLowerCase()) ? await resolveClassWidth(type, sources.terrain).catch(() => undefined) : undefined;

    if (width) {
      classWidths.set(type.toLowerCase(), width);
    }
  }
  const factions = await listSkirmishFactions(sources.facts);
  const factionSides = await readFactionSides(sources.facts, [...factions.map((faction) => faction.faction), 'FactionCivilian', 'FactionNeutral']);

  const request: MapBuildRequest = {
    settings,
    context: {
      mapName: getMapStringKey(undefined, name),
      rules,
      classWidths,
      terrainTypes: types,
      factions,
      factionSides,
      objects,
      budget: readWorldBudget(),
      catalogue,
    },
  };

  return workerScript ? buildMapInWorker(workerScript, request, signal) : buildRequestedMap(request);
};

export const generateInLoadOrder = async (
  settings: PanelSettings,
  name: string,
  sources: MapGeneratorSources,
  rules?: GeneratorRules,
  signal?: AbortSignal,
): Promise<GeneratedMap> => {
  const read = rules ?? (await readGeneratorRules(sources.facts)).rules;
  const catalogue = await sources.readCatalogue?.().catch(() => undefined);
  const objects = await readWorldObjects(sources.facts, catalogue);

  return generateMap(settings, name, read, objects, catalogue, sources, signal);
};
