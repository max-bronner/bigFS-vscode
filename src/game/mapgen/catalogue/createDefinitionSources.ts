import type { CatalogueSources } from './readLoadOrderCatalogue';

export interface Definitions {
  terrain: ReadonlyMap<string, readonly string[]>;
  objects: ReadonlyMap<string, readonly string[]>;
  macros: ReadonlyMap<string, string>;
}

const readName = (lines: readonly string[]) => lines[0].trim().split(/\s+/)[1];

export const createDefinitionSources = ({ terrain, objects, macros }: Definitions, readFile: CatalogueSources['readFile']): CatalogueSources => ({
  listTerrainTypes: () => [...terrain.values()].map(readName),
  readTerrainBlock: async (name) => terrain.get(name.toLowerCase())?.slice(1),
  readFile,
  listTemplates: () => [...objects.values()].map(readName),
  readDefinition: async (name) => objects.get(name.toLowerCase()),
  findMacro: (name) => macros.get(name.toUpperCase()),
});
