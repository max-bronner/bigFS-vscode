import { stat } from 'fs/promises';
import path from 'path';
import * as vscode from 'vscode';
import { describeError } from '../../core/errors';
import { isSameBytes } from '../../core/isSameBytes';
import { HEADER_LENGTH, type BigFileEntry } from '../../formats/big/bigFormat';
import { createEmptyArchive } from '../../formats/big/emptyArchive';
import { getNewMapPath } from '../../formats/map/mapBuilder';
import type { MapFile } from '../../formats/map/mapFile';
import { readArchiveIndexTable, readEntryData, writeArchiveFile } from '../../node/archiveFile';
import type { ArchiveModel } from '../archives/archiveModel';
import { ProtectedArchiveError } from '../archives/archivePolicy';
import type { ModTarget } from '../archives/modTargets';
import { getChildUri, getNodeUri } from '../archives/nodeAddress';
import { writeMapIni, writeMapPreview, writeMapSettingsStrings, type SettingsFileSystem } from './mapSettingsFiles';
import { isInstallFolder } from '../../game/install/installLayers';
import { MAP_CACHE_PATH, buildNewMapCache, describeLosingCache, isUserDataMapsFolder, type MapCacheSources, type NewMapCache, type WinningMapCache } from './newMapCache';

export type MapTargetArchives = Pick<
  ArchiveModel,
  'getSources' | 'getArchivesOf' | 'isReadOnlyUri' | 'getArchiveByPath' | 'loadArchiveOf' | 'getNode' | 'getFileContent' | 'writeFiles' | 'scanWorkspace'
>;

export type SavedMap = ({ uri: vscode.Uri } | { archivePath: string; entryPath: string }) & {
  cacheWarning?: string;
};

export interface MapCacheRequest {
  sources: MapCacheSources;
  time: number;
}

export interface NewMapFiles {
  name: string;
  bytes: Uint8Array;
  map: MapFile;
  hasPreview: boolean;
  mapIni?: string;
  cache?: MapCacheRequest;
}

const describeCacheFailure = (error: unknown): string => vscode.l10n.t('The map was saved without a map cache entry: {0}', describeError(error));

const guardCache = async (build: () => Promise<NewMapCache>): Promise<NewMapCache> => {
  try {
    return await build();
  } catch (error) {
    return { warning: describeCacheFailure(error) };
  }
};

const buildCache = (files: NewMapFiles, own: Uint8Array | undefined, winning: WinningMapCache | undefined, loses?: string): Promise<NewMapCache> =>
  buildNewMapCache(
    own,
    winning,
    { name: files.name, bytes: files.bytes, map: files.map, strings: { name: files.name, description: undefined }, time: files.cache?.time ?? Date.now() },
    loses,
  );

export const getMapEntryPaths = (name: string): { map: string; strings: string; preview: string } => ({
  map: `maps/${name}/${name}.map`,
  strings: `maps/${name}/map.str`,
  preview: `maps/${name}/${name}_art.tga`,
});

const notFound = (uri: vscode.Uri) => Object.assign(new Error(vscode.l10n.t('{0} is not there', uri.path)), { code: 'FileNotFound' });

export const isOnDisk = (fsPath: string): Promise<boolean> =>
  stat(fsPath).then(
    () => true,
    () => false,
  );

const findEntry = (entries: ReadonlyMap<string, BigFileEntry>, entryPath: string) => entries.get(entryPath.toLowerCase());

export interface OverwriteChecks {
  confirmReplace(path: string): Promise<boolean>;
  closeEditors?(uri: vscode.Uri): Promise<boolean>;
}

const ensureWritten = async (bytes: Uint8Array, readBack: () => Promise<Uint8Array | undefined>, where: string): Promise<void> => {
  const read = await readBack().catch(() => undefined);

  if (!read || !isSameBytes(read, bytes)) {
    throw new Error(vscode.l10n.t('{0} reads back other bytes than were written, so the map was not saved there', where));
  }
};

const writeMapToArchiveFile = async (archivePath: string, files: NewMapFiles, { confirmReplace }: OverwriteChecks): Promise<SavedMap | undefined> => {
  const index = await readArchiveIndexTable(archivePath).catch(async (error: unknown) => {
    if (await isOnDisk(archivePath)) {
      throw error;
    }
    return { magic: 'BIG4', trailer: createEmptyArchive().subarray(HEADER_LENGTH), entries: [] as BigFileEntry[] };
  });
  const entries = new Map(index.entries.map((entry) => [entry.name.toLowerCase(), entry]));
  const paths = getMapEntryPaths(files.name);

  if (findEntry(entries, paths.map) && !(await confirmReplace(paths.map))) {
    return undefined;
  }
  const root = vscode.Uri.file(path.join(path.dirname(archivePath), `${path.basename(archivePath)}.root`));
  const toEntryPath = (uri: vscode.Uri) => path.posix.relative(root.path, uri.path);
  const put = (entryPath: string, content: Uint8Array) => {
    const held = findEntry(entries, entryPath);

    entries.set(entryPath.toLowerCase(), { name: held?.name ?? entryPath, storedName: held?.storedName, offset: 0, size: content.length, pendingData: content });
  };
  const fs: SettingsFileSystem = {
    readFile: async (uri) => {
      const entry = findEntry(entries, toEntryPath(uri));

      if (!entry) {
        throw notFound(uri);
      }
      return readEntryData(archivePath, entry);
    },
    writeFile: async (uri, content) => put(toEntryPath(uri), content),
  };
  const mapUri = vscode.Uri.joinPath(root, ...paths.map.split('/'));

  const ownCache = findEntry(entries, MAP_CACHE_PATH);
  const { cache: request } = files;
  const cache = request && (await guardCache(async () => buildCache(files, ownCache && (await readEntryData(archivePath, ownCache)), await request.sources.findWinningCache())));

  put(paths.map, files.bytes);
  await writeMapSettingsStrings(fs, mapUri, files.map, { name: files.name, description: '' });
  await writeMapIni(fs, mapUri, files.mapIni);
  if (files.hasPreview) {
    await writeMapPreview(fs, mapUri, files.map);
  }
  if (cache?.bytes) {
    put(ownCache?.name ?? MAP_CACHE_PATH, cache.bytes);
  }
  await writeArchiveFile(archivePath, index, [...entries.values()]);
  await ensureWritten(
    files.bytes,
    async () => {
      const entry = (await readArchiveIndexTable(archivePath)).entries.find((each) => each.name.toLowerCase() === paths.map.toLowerCase());

      return entry && readEntryData(archivePath, entry);
    },
    vscode.l10n.t('{0} in {1}', paths.map, path.basename(archivePath)),
  );
  return { archivePath, entryPath: paths.map, cacheWarning: cache?.warning };
};

export const writeMapToArchive = async (archives: MapTargetArchives, archivePath: string, files: NewMapFiles, checks: OverwriteChecks): Promise<SavedMap | undefined> => {
  if (archives.isReadOnlyUri(vscode.Uri.file(archivePath))) {
    throw new ProtectedArchiveError(path.basename(archivePath));
  }
  let archive = archives.getArchiveByPath(archivePath);

  if (!archive) {
    await archives.scanWorkspace();
    archive = archives.getArchiveByPath(archivePath);
  }
  if (!archive) {
    return writeMapToArchiveFile(archivePath, files, checks);
  }
  await archives.loadArchiveOf(archive.root);

  const entries = getMapEntryPaths(files.name);
  const mapUri = getChildUri(archive.root, entries.map);

  if ((archives.getNode(mapUri) && !(await checks.confirmReplace(entries.map))) || !(await (checks.closeEditors?.(mapUri) ?? true))) {
    return undefined;
  }
  const written = new Map<string, { uri: vscode.Uri; content: Uint8Array }>([[mapUri.toString(), { uri: mapUri, content: files.bytes }]]);
  const fs: SettingsFileSystem = {
    readFile: async (uri) => {
      const node = archives.getNode(uri);
      const content = node && (await archives.getFileContent(node));

      if (!content) {
        throw notFound(uri);
      }
      return content;
    },
    writeFile: async (uri, content) => {
      written.set(uri.toString(), { uri, content });
    },
  };

  await writeMapSettingsStrings(fs, mapUri, files.map, { name: files.name, description: '' });
  await writeMapIni(fs, mapUri, files.mapIni);
  if (files.hasPreview) {
    await writeMapPreview(fs, mapUri, files.map);
  }
  let cacheWarning: string | undefined;

  if (files.cache) {
    const { sources } = files.cache;
    const ownNode = archives.getNode(getChildUri(archive.root, MAP_CACHE_PATH));
    const cacheUri = ownNode ? getNodeUri(ownNode) : getChildUri(archive.root, MAP_CACHE_PATH);
    const root = archive.root;
    const cache = await guardCache(async () => {
      const winning = await sources.findWinningCache(getNodeUri(root));
      const loses = describeLosingCache(path.basename(archivePath), sources.checkArchiveWins(archivePath, winning?.uri), winning);

      return buildCache(files, ownNode && (await archives.getFileContent(ownNode)), winning, loses);
    });

    if (cache.bytes) {
      written.set(cacheUri.toString(), { uri: cacheUri, content: cache.bytes });
    }
    cacheWarning = cache.warning;
  }
  await archives.writeFiles([...written.values()]);
  await ensureWritten(
    files.bytes,
    async () => {
      const node = archives.getNode(mapUri);

      return node && archives.getFileContent(node);
    },
    vscode.l10n.t('{0} in {1}', entries.map, path.basename(archivePath)),
  );
  return { uri: mapUri, cacheWarning };
};

export const writeMapToFolder = async (
  folder: vscode.Uri,
  files: NewMapFiles,
  isReadOnlyUri: (uri: vscode.Uri) => boolean,
  checks: OverwriteChecks,
): Promise<{ uri: vscode.Uri; cacheWarning?: string } | undefined> => {
  const relativePath = getNewMapPath(folder.path.split('/').pop() ?? '', files.name);
  const target = vscode.Uri.joinPath(folder, ...relativePath.split('/'));

  if (isReadOnlyUri(folder) || isReadOnlyUri(target)) {
    void vscode.window.showErrorMessage(vscode.l10n.t('{0} is a file the game shipped, which bigFS does not write over. Pick another folder or name.', target.fsPath));
    return undefined;
  }
  const exists = await vscode.workspace.fs.stat(target).then(
    () => true,
    () => false,
  );

  if ((exists && !(await checks.confirmReplace(relativePath))) || !(await (checks.closeEditors?.(target) ?? true))) {
    return undefined;
  }
  await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(target, '..'));
  await vscode.workspace.fs.writeFile(target, files.bytes);
  await ensureWritten(files.bytes, async () => vscode.workspace.fs.readFile(target), target.fsPath);
  await writeMapSettingsStrings(vscode.workspace.fs, target, files.map, { name: files.name, description: '' });
  await writeMapIni(vscode.workspace.fs, target, files.mapIni);
  if (files.hasPreview) {
    await writeMapPreview(vscode.workspace.fs, target, files.map);
  }
  const { cache } = files;
  const cacheWarning = cache && (await writeFolderCache(target, files, cache.sources, isReadOnlyUri).catch(describeCacheFailure));

  return { uri: target, cacheWarning };
};

const writeFolderCache = async (
  mapUri: vscode.Uri,
  files: NewMapFiles,
  sources: MapCacheSources,
  isReadOnlyUri: (uri: vscode.Uri) => boolean,
): Promise<string | undefined> => {
  const mapsFolder = vscode.Uri.joinPath(mapUri, '..', '..');

  if (isUserDataMapsFolder(mapsFolder.fsPath)) {
    return undefined;
  }
  const cacheUri = vscode.Uri.joinPath(mapsFolder, 'MapCache.ini');

  if (isReadOnlyUri(cacheUri)) {
    return vscode.l10n.t('{0} is a file the game shipped, which bigFS does not write over, so the map was saved without a map cache entry.', cacheUri.fsPath);
  }
  let own: Uint8Array | undefined;

  try {
    own = await vscode.workspace.fs.readFile(cacheUri);
  } catch (error) {
    if ((error as { code?: unknown } | undefined)?.code !== 'FileNotFound') {
      return describeCacheFailure(error);
    }
  }
  const installFolder = vscode.Uri.joinPath(mapsFolder, '..');
  const cache = await buildCache(files, own, await sources.findWinningCache(installFolder));

  if (!cache.bytes) {
    return cache.warning;
  }
  await vscode.workspace.fs.writeFile(cacheUri, cache.bytes);

  const names = await vscode.workspace.fs.readDirectory(installFolder).then(
    (entries) => entries.map(([name]) => name),
    () => [],
  );

  return isInstallFolder(names)
    ? vscode.l10n.t("{0} is loose in the game folder: from now on it wins over every archive's MapCache.ini, a mod's too.", cacheUri.fsPath)
    : undefined;
};

export const writeNewMap = async (target: ModTarget, files: NewMapFiles, archives: MapTargetArchives, checks: OverwriteChecks): Promise<SavedMap | undefined> => {
  if (target.kind === 'folder') {
    return writeMapToFolder(vscode.Uri.file(target.fsPath), files, (each) => archives.isReadOnlyUri(each), checks);
  }
  return writeMapToArchive(archives, target.fsPath, files, checks);
};
