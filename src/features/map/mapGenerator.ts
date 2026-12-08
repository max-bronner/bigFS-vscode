import * as vscode from 'vscode';
import type { Catalogue } from '../../game/mapgen/catalogue/buildCatalogue';
import { DEFAULT_GENERATOR_RULES } from '../../game/mapgen/generatorRules';
import { BIOME_CHOICE_IDS } from '../../game/mapgen/biomeChoices';
import { resolveGroundSets } from '../../game/mapgen/world/groundSets';
import { getShippedObjectSets } from '../../game/mapgen/world/objectSets';
import { PANEL_GENERATOR } from '../../game/mapgen/panelGenerator';
import { getRetailUsageTable } from '../../game/mapgen/catalogue/retailUsageTable';
import { MAX_PRESET_NAME, BUILT_IN_PRESETS, deletePreset, readStoredPresets, savePreset } from '../../game/mapgen/generatorPresets';
import { PRESETS_KEY, readWorldBudget } from '../../services/map/generateMap';
import type { CreateGeneratorMessage, GeneratorBiomeChoice, GeneratorPresetList } from '../../webview/map/protocol';

export const listPresets = (state: vscode.Memento): GeneratorPresetList => ({
  builtIn: [...BUILT_IN_PRESETS],
  saved: readStoredPresets(state.get<unknown>(PRESETS_KEY)),
});

export const storePreset = async (state: vscode.Memento, given: unknown): Promise<string | undefined> => {
  const settings = PANEL_GENERATOR.readSettings(given);
  const presetName = (
    await vscode.window.showInputBox({
      title: vscode.l10n.t('Save Generator Preset'),
      prompt: vscode.l10n.t('The preset keeps the map type, its options and the biomes, not the seed, size or players'),
      validateInput: (value) => (!value.trim() ? vscode.l10n.t('Give the preset a name') : value.trim().length > MAX_PRESET_NAME ? vscode.l10n.t('At most {0} characters', MAX_PRESET_NAME) : undefined),
    })
  )?.trim();

  if (!presetName || 'refusal' in settings) {
    return undefined;
  }
  await state.update(PRESETS_KEY, savePreset(listPresets(state).saved, presetName, settings));
  return presetName;
};

export const removePreset = (state: vscode.Memento, name: string): Thenable<void> => state.update(PRESETS_KEY, deletePreset(listPresets(state).saved, name));

export const listBiomeChoices = (hasType: (name: string) => boolean, catalogue?: Catalogue): GeneratorBiomeChoice[] =>
  PANEL_GENERATOR.biomes.map((choice) => {
    const [set] = resolveGroundSets([choice.id], undefined, catalogue);
    const parts = [set.grass.map(([name]) => name), set.meadow, set.floor, set.dirt, set.path, set.stone, set.ford, set.shore, set.bed, set.rock, set.cliff];

    return { ...choice, missing: parts.filter((names) => names.length && !names.some(hasType)).length };
  });

export const getShippedGenerator = (state: vscode.Memento): CreateGeneratorMessage => ({
  kind: 'createGenerator',
  label: PANEL_GENERATOR.label,
  defaults: PANEL_GENERATOR.defaults,
  rules: DEFAULT_GENERATOR_RULES,
  rulesNote: vscode.l10n.t('Castle radius {0}, farm radius {1} (shipped values)', DEFAULT_GENERATOR_RULES.castleRadius, DEFAULT_GENERATOR_RULES.farmRadius),
  biomes: PANEL_GENERATOR.biomes.map((biome) => ({ ...biome, missing: 0 })),
  objects: getShippedObjectSets(BIOME_CHOICE_IDS),
  budget: readWorldBudget(),
  presets: listPresets(state),
  usage: getRetailUsageTable(),
  isShipped: true,
});
