import path from 'path';
import { Uri, workspace } from 'vscode';
import { getNewMapPath } from '../../formats/map/mapBuilder';
import type { MapCheckFacts, ObjectLimits } from '../../formats/map/mapCheck';
import type { MergedCatalogue } from '../../game/mapgen/catalogue/userCatalogue';
import type { GeneratedMap } from '../../game/mapgen/generatorBackend';
import type { GeneratorPreset } from '../../game/mapgen/generatorPresets';
import type { PanelSettings } from '../../game/mapgen/panelGenerator';
import { readArchiveIndexTable } from '../../node/archiveFile';
import { settings } from '../../platform/settings';
import type { ModTarget } from '../archives/modTargets';
import { getChildUri } from '../archives/nodeAddress';
import type { Services } from '../createServices';
import { generateInLoadOrder } from '../map/generateMap';
import { createMapCheckFactReader, readObjectLimits } from '../map/mapCheckFacts';
import { getPreviewUri } from '../map/mapSettingsFiles';
import { MAP_CACHE_PATH, createMapCacheSources } from '../map/newMapCache';
import { getMapEntryPaths, writeNewMap, type NewMapFiles } from '../map/writeNewMap';

export interface NewMapFilePlan {
  path: string;
  exists: boolean;
  uri?: Uri;
}

export interface NewMapPlan {
  files: NewMapFilePlan[];
  refusal?: string;
  cacheUri?: Uri;
}

export interface MapToolServices {
  readFile(uri: Uri, maxBytes: number): Promise<Uint8Array>;
  readCheckFacts(near: Uri, templates: readonly string[]): Promise<MapCheckFacts>;
  getObjectLimits(): ObjectLimits;
  readCatalogue(near: Uri): Promise<MergedCatalogue>;
  readSavedPresets(): GeneratorPreset[];
  generate(near: Uri, settings: PanelSettings, name: string): Promise<GeneratedMap>;
  planNewMap(target: ModTarget, name: string): Promise<NewMapPlan>;
  writeNewMap(target: ModTarget, files: NewMapFiles, options: { addToMapCache: boolean }): Promise<{ address: string; cacheWarning?: string } | undefined>;
}

const isThere = async (uri: Uri): Promise<boolean> => {
  try {
    await workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
};

const formatAddress = (uri: Uri): string => (uri.scheme === 'file' ? uri.fsPath : uri.toString(true));

export const createMapToolServices = ({ archives, gameView, mapReaders }: Pick<Services, 'archives' | 'gameView' | 'mapReaders'>): MapToolServices => {
  const mapCache = createMapCacheSources(archives, gameView);
  const refuseInstall = (where: string): NewMapPlan => ({
    files: [],
    refusal: `${where} is part of a game install or an archive the game ships, which the tools never write. Give a mod folder or a mod archive as target.`,
  });

  return {
    readFile: async (uri, maxBytes) => {
      const { size } = await workspace.fs.stat(uri);

      if (size > maxBytes) {
        throw new Error(`it holds ${size} bytes, more than the ${maxBytes} a map is read up to`);
      }
      return workspace.fs.readFile(uri);
    },
    readCheckFacts: (near, templates) => createMapCheckFactReader(mapReaders.getCheckFactSources(near))(templates),
    getObjectLimits: () => readObjectLimits(settings.mapObjectLimits.get()),
    readCatalogue: (near) => mapReaders.readGenerationCatalogue(near),
    readSavedPresets: () => mapReaders.readSavedPresets(),
    generate: (near, given, name) => generateInLoadOrder(given, name, mapReaders.getGeneratorSources(near)),
    planNewMap: async (target, name) => {
      if (target.kind === 'folder') {
        const folder = Uri.file(target.fsPath);
        const mapUri = Uri.joinPath(folder, ...getNewMapPath(path.basename(target.fsPath), name).split('/'));
        const uris = [mapUri, Uri.joinPath(mapUri, '..', 'map.str'), getPreviewUri(mapUri)];

        if ([folder, ...uris].some((uri) => archives.isReadOnlyUri(uri))) {
          return refuseInstall(target.fsPath);
        }
        return {
          files: await Promise.all(uris.map(async (uri) => ({ path: uri.fsPath, exists: await isThere(uri), uri }))),
          cacheUri: Uri.joinPath(mapUri, '..', '..', 'MapCache.ini'),
        };
      }
      if (archives.isReadOnlyUri(Uri.file(target.fsPath))) {
        return refuseInstall(target.fsPath);
      }

      const entries = Object.values(getMapEntryPaths(name));
      const archive = archives.getArchiveByPath(target.fsPath);

      if (archive) {
        await archives.loadArchiveOf(archive.root);
        return {
          files: entries.map((entry) => {
            const uri = getChildUri(archive.root, entry);

            return { path: formatAddress(uri), exists: !!archives.getNode(uri), uri };
          }),
          cacheUri: getChildUri(archive.root, MAP_CACHE_PATH),
        };
      }

      const held = await readArchiveIndexTable(target.fsPath).then(
        (index) => new Set(index.entries.map((entry) => entry.name.toLowerCase())),
        async (error: unknown) => {
          if (await isThere(Uri.file(target.fsPath))) {
            throw error;
          }
          return new Set<string>();
        },
      );

      return { files: entries.map((entry) => ({ path: `${target.fsPath} › ${entry}`, exists: held.has(entry.toLowerCase()) })) };
    },
    writeNewMap: async (target, files, { addToMapCache }) => {
      const cache = addToMapCache ? { sources: mapCache, time: Date.now() } : undefined;
      const saved = await writeNewMap(target, { ...files, cache }, archives, { confirmReplace: async () => false });

      return saved && { address: 'uri' in saved ? formatAddress(saved.uri) : `${saved.archivePath} › ${saved.entryPath}`, cacheWarning: saved.cacheWarning };
    },
  };
};
