import type { Catalogue } from '../../../game/mapgen/catalogue/buildCatalogue';
import type { RetailUsageTable } from '../../../game/mapgen/catalogue/retailUsageTable';
import type { GeneratorPlanPreview, GeneratorPreview, GeneratorPreviewRequest } from '../../../game/mapgen/generatorBackend';
import type { ResolvedObjectSets } from '../../../game/mapgen/world/objectSets';
import type { PanelSettings } from '../../../game/mapgen/panelGenerator';
import type { GeneratorPreset } from '../../../game/mapgen/generatorPresets';

export interface GeneratorBiomeChoice {
  id: string;
  label: string;
  missing: number;
  weather: number;
}

export interface GeneratorPresetList {
  builtIn: GeneratorPreset[];
  saved: GeneratorPreset[];
}

export type PreviewRequest = GeneratorPreviewRequest<PanelSettings, ResolvedObjectSets>;

export interface PreviewListsMessage {
  kind: 'lists';
  table: RetailUsageTable;
  catalogue?: Catalogue;
}

export type PreviewWorkerMessage = PreviewListsMessage | PreviewRequest;

export interface PreviewPlanReply extends GeneratorPlanPreview {
  stage: 'plan';
}

export type PreviewReply = PreviewPlanReply | GeneratorPreview | { id: number; error: string };
