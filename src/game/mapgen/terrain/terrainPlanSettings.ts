import { DEFAULT_GENERATOR_SETTINGS, type GeneratorSettings } from '../generatorSettings';

export type LayerStep = 'small' | 'medium' | 'large';

export type BasePlacement = 'same' | 'rows' | 'span';

export type MountainLevel = 'none' | 'low' | 'medium' | 'high';

export type RimStyle = 'cliffs' | 'slopes' | 'mixed';

export type ChokeWidth = 'narrow' | 'normal' | 'open';

export type DetailLevel = 'low' | 'medium' | 'high';

export type CrossingKind = 'fords' | 'bridges' | 'mixed';

export interface MountainPlaces {
  edges: boolean;
  between: boolean;
  mesas: boolean;
}

export interface TerrainPlanSettings extends GeneratorSettings {
  layers: number;
  layerStep: LayerStep;
  bases: BasePlacement;
  mountains: MountainLevel;
  mountainPlaces: MountainPlaces;
  rims: RimStyle;
  chokes: ChokeWidth;
  streams: boolean;
  denseWoods: number;
  details: DetailLevel;
  chosenBiomes?: readonly string[];
  crossings: number;
  crossingKind: CrossingKind;
}

export const DEFAULT_TERRAIN_PLAN_SETTINGS: TerrainPlanSettings = {
  ...DEFAULT_GENERATOR_SETTINGS,
  water: 'none',
  layers: 2,
  layerStep: 'medium',
  bases: 'same',
  mountains: 'medium',
  mountainPlaces: { edges: true, between: true, mesas: true },
  rims: 'cliffs',
  chokes: 'normal',
  streams: false,
  denseWoods: 1,
  details: 'medium',
  crossings: 0,
  crossingKind: 'fords',
};
