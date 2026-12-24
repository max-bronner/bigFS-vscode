import * as vscode from 'vscode';
import { decodeIniText } from '../../core/windows1252';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import type { Catalogue } from '../../game/mapgen/catalogue/buildCatalogue';
import { createCatalogueCache, readLoadOrderCatalogue, type CatalogueSources } from '../../game/mapgen/catalogue/readLoadOrderCatalogue';
import { mergeUserCatalogue, readUserCatalogue, type MergedCatalogue } from '../../game/mapgen/catalogue/userCatalogue';
import { readStoredPresets, type GeneratorPreset } from '../../game/mapgen/generatorPresets';
import { composeLineage, findOwnDefinition, type LineageStep } from '../../game/objects/effectiveObject';
import { sliceDefinition } from '../../game/objects/sliceDefinition';
import type { TerrainTextureSources } from '../../game/terrain/resolveClassWidth';
import type { CatalogueStore } from '../../node/catalogueStore';
import { settings } from '../../platform/settings';
import type { EntryLocator } from '../entryLocator';
import { parseTemplateHeader } from '../ini/effectiveObject';
import type { SageIniDocuments } from '../ini/sageIniDocuments';
import type { SageIniIndex } from '../ini/sageIniIndex';
import { createLineCache } from '../ini/workspaceText';
import { PRESETS_KEY, type MapGeneratorSources } from './generateMap';
import type { MapCheckFactSources } from './mapCheckFacts';

export const USER_CATALOGUE_KEY = 'bigfs.map.generationCatalogue';

export const readStoredUserCatalogue = (state: Pick<vscode.Memento, 'get'>) => readUserCatalogue(state.get<unknown>(USER_CATALOGUE_KEY));

export const TEMPLATE_KEYWORDS = ['Object', 'ChildObject', 'ObjectReskin'];

export const MAX_TEMPLATES = 20000;

const GAME_DATA_PATH = 'data/ini/gamedata.ini';

const MAX_LINEAGE = 8;

const MAX_DEFINITION_LINES = 20000;

const CATALOGUE_FOLDERS = ['data/ini', 'art/terrain'];

export interface MapReaderSources {
  index: SageIniIndex;
  documents: SageIniDocuments;
  locator: EntryLocator;
  state: Pick<vscode.Memento, 'get'>;
  catalogueStore?: CatalogueStore;
  version?: string;
}

export type DefinitionReader = (keywords: readonly string[], name: string) => Promise<string[] | undefined>;

export interface MapReaders {
  getTerrainTextureSources(near: vscode.Uri): TerrainTextureSources;
  createDefinitionReader(near: vscode.Uri): DefinitionReader;
  createTemplateReader(near: vscode.Uri, readOwnIni?: () => Promise<string | undefined>): (name: string) => Promise<string[] | undefined>;
  getCheckFactSources(near: vscode.Uri): MapCheckFactSources;
  listTemplates(): string[];
  getLoadOrderKey(near: vscode.Uri): string;
  readCatalogue(near: vscode.Uri): Promise<Catalogue>;
  readGenerationCatalogue(near: vscode.Uri): Promise<MergedCatalogue>;
  getGeneratorSources(near: vscode.Uri): MapGeneratorSources;
  readSavedPresets(): GeneratorPreset[];
}

export const createMapReaders = ({ index, documents, locator, state, catalogueStore, version }: MapReaderSources): MapReaders => {
  const catalogues = createCatalogueCache();

  const getTerrainTextureSources = (near: vscode.Uri): TerrainTextureSources => {
    const readLines = createLineCache();

    return {
      readTerrainBlock: async (name) => {
        await index.whenReady();

        const [definition] = index.findDefinitions('Terrain', name, near);

        return definition && (await readLines(definition.uri)).slice(definition.line + 1, definition.endLine);
      },
      readFile: (path) => locator.read(path, near),
    };
  };

  const createDefinitionReader = (near: vscode.Uri): DefinitionReader => {
    const readLines = createLineCache();

    return async (keywords, name) => {
      await index.whenReady();

      const place = keywords.map((keyword) => index.findDefinitions(keyword, name, near)[0]).find(Boolean);

      return place && sliceDefinition(await readLines(place.uri), place, MAX_DEFINITION_LINES);
    };
  };

  const createTemplateReader = (near: vscode.Uri, readOwnIni?: () => Promise<string | undefined>) => {
    const readDefinition = createDefinitionReader(near);

    return async (name: string): Promise<string[] | undefined> => {
      const schema = await documents.getSchema();
      const lineage: LineageStep[] = [];
      let header = '';

      for (let next: string | undefined = name, depth = 0; next && depth < MAX_LINEAGE; depth++) {
        const lines = await readDefinition(TEMPLATE_KEYWORDS, next);
        const parsed = lines && parseSageIni(lines, schema);
        const block = parsed?.blocks[0];

        if (!lines || !parsed || !block) {
          break;
        }

        const step = parseTemplateHeader(lines[0]);

        if (lineage.some((each) => each.name.toLowerCase() === step.name.toLowerCase())) {
          break;
        }
        header ||= lines[0].trim();
        lineage.unshift({ name: step.name, lines, block, statements: parsed.statements });
        next = step.parent;
      }
      const own = lineage.length ? findOwnDefinition(await readOwnIni?.(), name, schema) : undefined;

      if (own) {
        lineage.push(own);
      }
      return lineage.length ? composeLineage(lineage, header).split('\n') : undefined;
    };
  };

  const getCheckFactSources = (near: vscode.Uri): MapCheckFactSources => {
    const readDefinition = createDefinitionReader(near);

    return {
      readObject: createTemplateReader(near),
      readPlayerTemplate: (name) => readDefinition(['PlayerTemplate'], name),
      listPlayerTemplates: () => index.getNames('PlayerTemplate'),
      listObjectNames: () => [...new Set(['Object', 'ChildObject'].flatMap((namespace) => index.getNames(namespace)))],
      readGameData: async () => {
        const bytes = await locator.read(GAME_DATA_PATH, near);

        return bytes && decodeIniText(bytes);
      },
      findMacro: (name) => index.findMacro(name, near)?.value,
    };
  };

  const listTemplates = (): string[] =>
    [...new Set(TEMPLATE_KEYWORDS.flatMap((namespace) => index.getNames(namespace)))].sort().slice(0, MAX_TEMPLATES);

  const getLoadOrderKey = (near: vscode.Uri): string => `${locator.getStackKey(near)}|${index.revision}|${locator.revision}`;

  const getStoredCatalogueKey = async (near: vscode.Uri): Promise<string | undefined> => {
    if (!catalogueStore || vscode.workspace.textDocuments.some((document) => document.isDirty && /\.(ini|inc)$/i.test(document.uri.path))) {
      return undefined;
    }
    try {
      const files = await locator.listLoadOrderFiles(near, CATALOGUE_FOLDERS);
      const stamps = await Promise.all(
        files.map(async (file) => {
          const { size, mtime } = await vscode.workspace.fs.stat(file);

          return `${file.fsPath.toLowerCase()}|${size}|${mtime}`;
        }),
      );

      return [vscode.l10n.t('bigFS {0}', version ?? ''), settings.iniGame.get(), ...stamps.sort()].join('\n');
    } catch {
      return undefined;
    }
  };

  const getCatalogueSources = (near: vscode.Uri): CatalogueSources => {
    const terrain = getTerrainTextureSources(near);
    const readDefinition = createDefinitionReader(near);

    return {
      listTerrainTypes: () => index.getNames('Terrain'),
      readTerrainBlock: (name) => terrain.readTerrainBlock(name),
      readFile: (path) => locator.readGameFile(path, near),
      listTemplates,
      readDefinition: (name) => readDefinition(TEMPLATE_KEYWORDS, name),
      findMacro: (name) => index.findMacro(name, near)?.value,
    };
  };

  const readCatalogue = async (near: vscode.Uri): Promise<Catalogue> => {
    await index.whenReady();

    return catalogues.get(getLoadOrderKey(near), async () => {
      const key = await getStoredCatalogueKey(near);
      const kept = key === undefined ? undefined : await catalogueStore?.read(key);

      if (kept) {
        return kept;
      }
      const read = await readLoadOrderCatalogue(getCatalogueSources(near));

      if (key !== undefined) {
        void catalogueStore?.write(key, read);
      }
      return read;
    });
  };

  const readGenerationCatalogue = async (near: vscode.Uri): Promise<MergedCatalogue> =>
    mergeUserCatalogue(await readCatalogue(near), readStoredUserCatalogue(state).catalogue);

  return {
    getTerrainTextureSources,
    createDefinitionReader,
    createTemplateReader,
    getCheckFactSources,
    listTemplates,
    getLoadOrderKey,
    readCatalogue,
    readGenerationCatalogue,
    getGeneratorSources: (near) => ({
      terrain: getTerrainTextureSources(near),
      facts: getCheckFactSources(near),
      listTerrainTypes: () => index.getNames('Terrain'),
      readCatalogue: () => readGenerationCatalogue(near),
    }),
    readSavedPresets: () => readStoredPresets(state.get<unknown>(PRESETS_KEY)),
  };
};
