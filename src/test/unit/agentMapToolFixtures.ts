import type { Uri } from 'vscode';
import { DEFAULT_OBJECT_LIMITS, type MapCheckFacts } from '../../formats/map/mapCheck';
import { getClimateHint, type ObjectEntry, type TextureEntry } from '../../game/mapgen/catalogue/catalogueModel';
import type { MergedCatalogue } from '../../game/mapgen/catalogue/userCatalogue';
import type { GeneratorPreset } from '../../game/mapgen/generatorPresets';
import type { MapToolServices } from '../../services/agentTools/createMapToolServices';

export const FAKE_FACTS: MapCheckFacts = {
  buffered: [{ template: 'testtree', kind: 'tree', model: 'testtree_model' }],
  castleSites: [],
  minEdgeDistance: 30,
  heightVariation: 10,
  claimCellSize: 20,
  maxRoadSegments: undefined,
  castle: { radius: 280, template: 'TestCastle' },
  farms: [],
};

const texture = (name: string, confidence: number, isUsable: boolean): TextureEntry => ({
  kind: 'texture',
  name,
  type: 'grass',
  situations: [],
  family: name,
  biomes: { temperate: 0.9 },
  climate: getClimateHint({ temperate: 0.9 }),
  slope: [0, 0.3],
  weight: 1,
  confidence,
  isUsable,
  evidence: [{ source: 'ini', note: 'Class = Type Grass' }],
});

const object = (name: string, type: ObjectEntry['type'], confidence: number, isUsable: boolean): ObjectEntry => ({
  kind: 'object',
  name,
  type,
  situations: ['forest'],
  biomes: { woodland: 0.8 },
  climate: getClimateHint({ woodland: 0.8 }),
  slope: [0, 0.5],
  weight: 1,
  confidence,
  isUsable,
  evidence: [{ source: 'name', note: `named ${type}` }],
  isHarvestable: false,
});

export const FAKE_CATALOGUE: MergedCatalogue = {
  textures: [texture('TestGrass', 0.9, true), texture('TestOddGround', 0.3, false)],
  objects: [object('TestTree', 'tree', 0.8, true), object('TestRock', 'rock', 0.4, false)],
  missing: ['TestMissing'],
};

export interface FakeMapOptions {
  saved?: GeneratorPreset[];
  generate?: MapToolServices['generate'];
  cacheChoices?: boolean[];
  cacheWarning?: string;
}

const listNewMapPaths = (folder: string, name: string): string[] => {
  const map = `${folder}/maps/${name}/${name}.map`;

  return [map, `${folder}/maps/${name}/map.str`, `${folder}/maps/${name}/${name}_art.tga`];
};

export const createFakeMapServices = (files: Map<string, Uint8Array>, options: FakeMapOptions = {}): MapToolServices => ({
  readFile: async (uri, maxBytes) => {
    const bytes = files.get(uri.toString());

    if (!bytes) {
      throw new Error(`${uri.toString()} not found`);
    }
    if (bytes.length > maxBytes) {
      throw new Error('too large');
    }
    return bytes;
  },
  readCheckFacts: async () => FAKE_FACTS,
  getObjectLimits: () => DEFAULT_OBJECT_LIMITS,
  readCatalogue: async () => FAKE_CATALOGUE,
  readSavedPresets: () => options.saved ?? [],
  generate: options.generate ?? (async () => Promise.reject(new Error('no generator in this test'))),
  planNewMap: async (target, name) =>
    target.kind === 'folder'
      ? { files: listNewMapPaths(target.fsPath, name).map((path) => ({ path, exists: files.has(`file:${path}`), uri: { scheme: 'file', path, fsPath: path, toString: () => `file:${path}` } as unknown as Uri })) }
      : { files: [], refusal: 'the fake writes folders only' },
  writeNewMap: async (target, { name, bytes }, { addToMapCache }) => {
    const paths = listNewMapPaths(target.fsPath, name);

    if (paths.some((path) => files.has(`file:${path}`))) {
      return undefined;
    }
    paths.forEach((path, at) => files.set(`file:${path}`, at === 0 ? bytes : Buffer.from(path, 'latin1')));
    options.cacheChoices?.push(addToMapCache);
    return { address: paths[0], cacheWarning: addToMapCache ? options.cacheWarning : undefined };
  },
});
