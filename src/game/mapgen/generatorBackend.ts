import type { MapFile } from '../../formats/map/mapFile';
import type { SkirmishFaction } from '../../formats/map/mapSides';
import type { Catalogue } from './catalogue/buildCatalogue';
import type { GeneratorSettings } from './generatorSettings';

export type GeneratorBaseSettings = Pick<GeneratorSettings, 'width' | 'height' | 'border' | 'players' | 'seed'>;

export interface GeneratorRules {
  castleRadius: number;
  farmRadius: number;
  claimCellSize: number;
  minEdgeDistance: number;
  heightVariation: number;
}

export interface GeneratorBudget {
  total: number;
  trees: number;
  shrubs: number;
  props: number;
  treeModels: number;
  shrubModels: number;
  propModels: number;
}

export interface GeneratorBiome {
  id: string;
  label: string;
  weather: number;
}

export interface GeneratorPreviewRequest<S extends GeneratorBaseSettings, O> {
  id: number;
  settings: S;
  rules: GeneratorRules;
  world?: { objects: O; budget: GeneratorBudget };
  catalogue?: Catalogue;
}

export interface GeneratorPreview {
  id: number;
  width: number;
  height: number;
  border: number;
  samples: Uint16Array;
  heightStep: number;
  planes: Uint8Array;
  water: [number, number][][];
  starts: [number, number][];
  farms: { centre: [number, number]; radius: number }[];
  zoneRadius: number;
  paths: [number, number][][];
  rivers: [number, number][][];
  objects: { xs: Float32Array; ys: Float32Array; roles: Uint8Array };
  roleNames: readonly string[];
  farmSpots: { xs: Float32Array; ys: Float32Array; owners: Int8Array };
  farmCounts: number[];
  plan?: PreviewPlan;
  seed: number;
  report: string;
  isValid: boolean;
  time: number;
}

export interface PreviewPlan {
  labels: Uint16Array;
  roles: Uint8Array;
  roleNames: readonly string[];
  owners: Int8Array;
  layers: Uint8Array;
  layerCount: number;
  rims: Uint8Array;
  rimNames: readonly string[];
  routes: [number, number][][];
  ramps: [number, number][][];
}

export interface GeneratorPlanPreview {
  id: number;
  width: number;
  height: number;
  border: number;
  starts: [number, number][];
  plan: PreviewPlan;
}

export interface GeneratorBuildContext<O> {
  mapName: string;
  rules: GeneratorRules;
  classWidths: ReadonlyMap<string, number>;
  hasType(name: string): boolean;
  factions: readonly SkirmishFaction[];
  factionSides: ReadonlyMap<string, string>;
  objects: O;
  budget: GeneratorBudget;
  catalogue?: Catalogue;
  now(): number;
}

export interface GeneratedMap {
  bytes: Uint8Array;
  map: MapFile;
  report: string;
  mapIni?: string;
}

export interface MapGeneratorBackend<S extends GeneratorBaseSettings, O> {
  id: string;
  label: string;
  defaults: S;
  biomes: readonly GeneratorBiome[];
  readSettings(value: unknown): S | { refusal: string };
  listTerrainTypes(settings: S, catalogue?: Catalogue): string[];
  preview(request: GeneratorPreviewRequest<S, O>): GeneratorPreview;
  previewPlan?(request: GeneratorPreviewRequest<S, O>): GeneratorPlanPreview;
  build(settings: S, context: GeneratorBuildContext<O>): GeneratedMap;
}
