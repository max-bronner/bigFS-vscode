import type { GeneratedMap, GeneratorBuildContext } from './generatorBackend';
import { PANEL_GENERATOR, type PanelSettings } from './panelGenerator';
import type { ResolvedObjectSets } from './world/objectSets';

export interface MapBuildRequest {
  settings: PanelSettings;
  context: Omit<GeneratorBuildContext<ResolvedObjectSets>, 'hasType' | 'now'> & { terrainTypes: readonly string[] };
}

export const buildRequestedMap = ({ settings, context: { terrainTypes, ...context } }: MapBuildRequest): GeneratedMap => {
  const known = new Set(terrainTypes.map((type) => type.toLowerCase()));

  return PANEL_GENERATOR.build(settings, { ...context, hasType: (type) => known.has(type.toLowerCase()), now: () => Date.now() });
};
