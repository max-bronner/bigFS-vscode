import path from 'path';
import * as vscode from 'vscode';
import { describeError } from '../../core/errors';
import { computeMapCacheEntry, getMapCachePath, writeMapCacheEntry } from '../../formats/map/mapCache';
import type { MapFile } from '../../formats/map/mapFile';
import type { ArchiveWin } from '../../game/install/checkArchiveWins';
import { findGameNode } from '../../game/install/gameView';
import type { ArchiveModel } from '../archives/archiveModel';
import type { GameViewModel } from '../archives/gameViewModel';
import { getNodeUri } from '../archives/nodeAddress';
import { checkTargetWins } from '../archives/writeTargets';
import type { MapStrings } from '../../formats/map/mapStrings';

export const MAP_CACHE_PATH = 'maps/MapCache.ini';

export interface WinningMapCache {
  uri: vscode.Uri;
  origin: string;
  read(): Promise<Uint8Array | undefined>;
}

export interface MapCacheSources {
  findWinningCache(near?: vscode.Uri): Promise<WinningMapCache | undefined>;
  checkArchiveWins(archivePath: string, winner: vscode.Uri | undefined): ArchiveWin;
}

export const createMapCacheSources = (
  archives: Pick<ArchiveModel, 'getArchiveByPath' | 'getSources' | 'loadOrder' | 'getFileContent'>,
  gameView: Pick<GameViewModel, 'getRoot'>,
): MapCacheSources => ({
  async findWinningCache(near) {
    const winner = findGameNode(await gameView.getRoot(near), MAP_CACHE_PATH)?.winner;

    if (!winner) {
      return undefined;
    }
    const { ref } = winner;
    const uri = ref.kind === 'entry' ? getNodeUri(ref.node) : ref.uri;

    return {
      uri,
      origin: archives.loadOrder.describeOrigin(uri) ?? winner.origin,
      read: () => (ref.kind === 'entry' ? archives.getFileContent(ref.node) : Promise.resolve(vscode.workspace.fs.readFile(ref.uri))),
    };
  },
  checkArchiveWins(archivePath, winner) {
    const archive = archives.getArchiveByPath(archivePath);
    const source = archive && archives.getSources().find((each) => each.id === archive.sourceId);

    return archive && source
      ? checkTargetWins(archives, { kind: 'archive', fsPath: archivePath, label: archive.name, source, archive }, MAP_CACHE_PATH, winner)
      : { wins: true };
  },
});

const USER_DATA_FOLDERS = ['my battle for middle-earth(tm) ii files', 'my the lord of the rings, the rise of the witch-king files'];

export const isUserDataMapsFolder = (fsPath: string): boolean => {
  const resolved = path.resolve(fsPath);

  return path.basename(resolved).toLowerCase() === 'maps' && USER_DATA_FOLDERS.includes(path.basename(path.dirname(resolved)).toLowerCase());
};

export interface CachedMap {
  name: string;
  bytes: Uint8Array;
  map: MapFile;
  strings: MapStrings;
  time: number;
}

export type NewMapCache = { bytes: Uint8Array; warning?: string } | { bytes?: undefined; warning: string };

export const buildNewMapCache = async (own: Uint8Array | undefined, winning: WinningMapCache | undefined, cached: CachedMap, loses?: string): Promise<NewMapCache> => {
  try {
    const base = own ?? (await winning?.read());

    if (!base) {
      return { warning: vscode.l10n.t('The map was saved without a map cache entry: no MapCache.ini in the load order to copy, and a cache of this map alone would hide every other map.') };
    }
    const entry = computeMapCacheEntry(cached.bytes, cached.map, { path: getMapCachePath(cached.name), time: cached.time, strings: cached.strings });

    return { bytes: writeMapCacheEntry(base, entry), warning: loses };
  } catch (error) {
    return { warning: vscode.l10n.t('The map was saved without a map cache entry: {0}', describeError(error)) };
  }
};

export const describeLosingCache = (archiveName: string, win: ArchiveWin, winner: WinningMapCache | undefined): string | undefined => {
  if (win.wins) {
    return undefined;
  }
  const origin = winner?.origin ?? MAP_CACHE_PATH;

  return win.suggestion
    ? vscode.l10n.t('The MapCache.ini in {0} loses to the one in {1}, so the game will not list the map. Rename the archive to {2} to make it win.', archiveName, origin, win.suggestion)
    : vscode.l10n.t('The MapCache.ini in {0} loses to the one in {1}, so the game will not list the map.', archiveName, origin);
};
