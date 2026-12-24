import { DEFAULT_BORDER } from '../../formats/map/mapBuilder';
import { l10n } from '../../core/l10n';

export type StartLayout = 'corners' | 'ring' | 'lines' | 'free';

export type HillLevel = 'flat' | 'rolling' | 'hilly' | 'mountains';

export type WaterKind = 'none' | 'lakes' | 'coast';

export type ResourceLevel = 'low' | 'normal' | 'high';

export type SymmetryMode = 'none' | 'rotational' | 'mirror';

export type ForestLevel = 'none' | 'sparse' | 'normal' | 'dense' | 'deep';

export interface GeneratorSettings {
  width: number;
  height: number;
  border: number;
  players: number;
  layout: StartLayout;
  symmetry: SymmetryMode;
  biomes: string[];
  hills: HillLevel;
  water: WaterKind;
  hasRiver: boolean;
  forests: ForestLevel;
  hasCreeps: boolean;
  resources: ResourceLevel;
  seed: number;
  weather: number;
  timeOfDay?: number;
}

export const START_LAYOUTS: readonly { value: StartLayout; label: string }[] = [
  { value: 'corners', label: l10n.t('Corners') },
  { value: 'ring', label: l10n.t('Ring') },
  { value: 'lines', label: l10n.t('Two lines') },
  { value: 'free', label: l10n.t('Free') },
];

export const RESOURCE_LEVELS: readonly { value: ResourceLevel; label: string; farms: number }[] = [
  { value: 'low', label: l10n.t('Low (3 farms)'), farms: 3 },
  { value: 'normal', label: l10n.t('Normal (4 farms)'), farms: 4 },
  { value: 'high', label: l10n.t('High (6 farms)'), farms: 6 },
];

export const getLayoutSymmetry = (layout: StartLayout): SymmetryMode => (layout === 'free' ? 'none' : layout === 'lines' ? 'mirror' : 'rotational');

export const DEFAULT_GENERATOR_SETTINGS: GeneratorSettings = {
  width: 450,
  height: 450,
  border: DEFAULT_BORDER,
  players: 4,
  layout: 'ring',
  symmetry: 'rotational',
  biomes: ['temperate'],
  hills: 'rolling',
  water: 'lakes',
  hasRiver: false,
  forests: 'normal',
  hasCreeps: true,
  resources: 'normal',
  seed: 1234,
  weather: 0,
};

export const getFarmTarget = (level: ResourceLevel): number => RESOURCE_LEVELS.find((each) => each.value === level)?.farms ?? 3;
