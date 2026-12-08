import { generateTerrain, type GeneratedTerrain, type TerrainOptions } from '../../game/mapgen/terrain/generateTerrain';
import { readGenerationSettings, resolveSettings, type GenerationSettings, type ResolvedSettings } from '../../game/mapgen/generationSettings';
import { planMap, type MapPlan } from '../../game/mapgen/plan/planMap';
import type { ShapedTerrain } from '../../game/mapgen/terrain/shapedTerrain';
import type { TerrainPlanSettings } from '../../game/mapgen/terrain/terrainPlanSettings';

export const settingsFor = (given: Partial<GenerationSettings> = {}): ResolvedSettings =>
  resolveSettings(readGenerationSettings({ archetype: 'riverValley', players: 2, width: 300, height: 300, seed: 1, ...given }));

const readGiven = (given: Partial<GenerationSettings>) => readGenerationSettings({ archetype: 'riverValley', players: 2, width: 300, height: 300, seed: 1, ...given });

const terrains = new Map<string, GeneratedTerrain>();
const plans = new Map<string, MapPlan>();

export const getTerrain = (given: Partial<GenerationSettings> = {}, options?: TerrainOptions): GeneratedTerrain => {
  const key = JSON.stringify([readGiven(given), options ?? null]);

  if (!terrains.has(key)) {
    terrains.set(key, generateTerrain(settingsFor(given), undefined, options));
  }
  return terrains.get(key)!;
};

export const getPlan = (given: Partial<GenerationSettings> = {}): MapPlan => {
  const key = JSON.stringify(readGiven(given));

  if (!plans.has(key)) {
    plans.set(key, planMap(settingsFor(given)));
  }
  return plans.get(key)!;
};

export const getShaped = (given: Partial<GenerationSettings> = {}, paint: Partial<TerrainPlanSettings> = {}): ShapedTerrain => {
  const { shaped } = getTerrain(given);

  return { ...shaped, settings: { ...shaped.settings, ...paint } };
};
