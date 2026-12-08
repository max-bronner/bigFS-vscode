import type { StartLayout, SymmetryMode } from '../generatorSettings';

export type ArchetypeId = 'riverValley' | 'highlandPlateaus' | 'lakeBasin' | 'openSteppe' | 'mountainPass' | 'coastAndIsles' | 'forestRealm';

export type RegionRole = 'base' | 'expansion' | 'contested' | 'flank' | 'wild' | 'water' | 'highland' | 'open';

export const REGION_ROLES: readonly RegionRole[] = ['base', 'expansion', 'contested', 'flank', 'wild', 'water', 'highland', 'open'];

export type RimStyle = 'cliff' | 'steepBank' | 'brokenCliff' | 'slopeBand' | 'steppedTerraces' | 'woodedBank';

export const RIM_STYLES: readonly RimStyle[] = ['cliff', 'steepBank', 'brokenCliff', 'slopeBand', 'steppedTerraces', 'woodedBank'];

export type ChokeWidth = 'narrow' | 'normal' | 'open';

export type CrossingKind = 'fords' | 'mixed' | 'bridges';

export type MountainLevel = 'low' | 'medium' | 'high';

export interface RoleRule {
  role: RegionRole;
  share: [number, number];
  depth?: [number, number];
  lateral?: [number, number];
  edge?: [number, number];
  centre?: [number, number];
  perPlayer?: number;
  clumping: number;
  clusterRegions?: number;
  shape?: 'cluster' | 'course';
  players?: [number, number];
}

export type LayerPick = number | 'depth' | 'between';

export interface LayerRule {
  count: [number, number];
  defaultCount: number;
  steps: readonly number[];
  byRole: Partial<Record<RegionRole, LayerPick>>;
  depthBands?: [number, number];
  baseSpan: number;
  rimRise?: number;
}

export interface RouteRule {
  entrances: [number, number];
  defaultEntrances: number;
  chokes: ChokeWidth;
}

export interface RimRule {
  weights: Partial<Record<RimStyle, number>>;
  dominant?: RimStyle;
}

export interface WaterRule {
  crossings: number;
  crossingKind: CrossingKind;
  ponds: [number, number];
  pondLayer: number;
  streams: number;
  sea?: number;
}

export interface ForestRule {
  level: 'sparse' | 'normal' | 'dense' | 'deep';
  denseWoods: number;
}

export interface Archetype {
  id: ArchetypeId;
  label: string;
  summary: string;
  players: [number, number];
  typicalPlayers: number;
  symmetries: readonly SymmetryMode[];
  layouts: readonly StartLayout[];
  roles: readonly RoleRule[];
  layers: LayerRule;
  routes: RouteRule;
  rims: RimRule;
  mountains: MountainLevel;
  innerBarriers?: 'mesas';
  water: WaterRule;
  forests?: ForestRule;
  biomes: readonly string[];
  trails: number;
  references: readonly string[];
}
