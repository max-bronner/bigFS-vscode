import { l10n } from '../../core/l10n';
import { BIOME_PROFILES, findBiomeProfile } from './biomes/biomeProfiles';

export interface BiomeChoice {
  id: string;
  label: string;
  weather: number;
}

export const BIOME_CHOICES: readonly BiomeChoice[] = BIOME_PROFILES.map(({ id, label, weather }) => ({ id, label, weather }));

export const BIOME_CHOICE_IDS: readonly string[] = BIOME_CHOICES.map((choice) => choice.id);

export const MAX_BIOMES = 3;

export const applyBiomeRules = (chosen: readonly string[], toggled: string): string[] =>
  chosen.includes(toggled) ? chosen.filter((id) => id !== toggled) : [...chosen, toggled].slice(-MAX_BIOMES);

const foldText = (text: string): string => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export const searchBiomes = <Choice extends BiomeChoice>(choices: readonly Choice[], query: string): Choice[] => {
  const words = foldText(query).split(/\s+/).filter(Boolean);

  return choices.filter((choice) => words.every((word) => foldText(choice.label).includes(word)));
};

export const formatChosenBiomes = (chosen: readonly string[], choices: readonly BiomeChoice[]): string =>
  chosen.length ? chosen.map((id) => choices.find((choice) => choice.id === id)?.label ?? id).join(', ') : l10n.t('Auto: the map type picks its own');

export const getBiomeWeather = (ids: readonly string[]): number => (ids.length && ids.every((id) => findBiomeProfile(id)?.weather === 1) ? 1 : 0);

export const getBiomeTimeOfDay = (ids: readonly string[]): number | undefined => (ids.length ? findBiomeProfile(ids[0])?.timeOfDay : undefined);
