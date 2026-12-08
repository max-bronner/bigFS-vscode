import { getTextureCandidates } from '../../../formats/ini/sageIniAssets';
import { getTerrainTexturePath } from '../../terrain/terrainTexture';
import { buildCatalogue, type Catalogue } from './buildCatalogue';
import { measureTextureColour } from './measureTextureColour';
import { readRetailUsage } from './readRetailUsage';
import { readTemplateFacts, readTerrainFacts, type TerrainFacts } from './readTemplateFacts';

const YIELD_EVERY = 16;

export interface CatalogueSources {
  listTerrainTypes(): string[];
  readTerrainBlock(name: string): Promise<readonly string[] | undefined>;
  readFile(path: string): Promise<Uint8Array | undefined>;
  listTemplates(): string[];
  readDefinition(name: string): Promise<readonly string[] | undefined>;
  findMacro(name: string): string | undefined;
}

const yieldToHost = () => new Promise<void>((resolve) => setImmediate(resolve));

const readTextureColour = async (texture: string, readFile: CatalogueSources['readFile']): Promise<[number, number, number] | undefined> => {
  for (const candidate of getTextureCandidates(getTerrainTexturePath(texture))) {
    const bytes = await readFile(candidate).catch(() => undefined);
    const colour = bytes && measureTextureColour(bytes);

    if (colour) {
      return colour;
    }
  }
  return undefined;
};

export const readLoadOrderCatalogue = async (sources: CatalogueSources): Promise<Catalogue> => {
  const textures: (TerrainFacts & { colour?: [number, number, number] })[] = [];
  let measured = 0;

  for (const name of [...new Set(sources.listTerrainTypes())]) {
    const lines = await sources.readTerrainBlock(name).catch(() => undefined);
    const facts = readTerrainFacts(name, lines ?? []);
    const colour = facts.texture ? await readTextureColour(facts.texture, sources.readFile) : undefined;

    textures.push({ ...facts, colour });
    if (++measured % YIELD_EVERY === 0) {
      await yieldToHost();
    }
  }

  const templates = await readTemplateFacts([...new Set(sources.listTemplates())], (name) => sources.readDefinition(name), (name) => sources.findMacro(name), yieldToHost);

  return buildCatalogue({ textures, templates, usage: readRetailUsage() });
};

export interface CatalogueCache {
  get(key: string, read: () => Promise<Catalogue>): Promise<Catalogue>;
}

const MAX_CACHED = 2;

export const createCatalogueCache = (): CatalogueCache => {
  const held = new Map<string, Promise<Catalogue>>();

  return {
    get(key, read) {
      let found = held.get(key);

      if (!found) {
        found = read();
        held.set(key, found);
        found.catch(() => held.delete(key));
        for (const old of [...held.keys()].slice(0, Math.max(0, held.size - MAX_CACHED))) {
          held.delete(old);
        }
      }
      return found;
    },
  };
};
