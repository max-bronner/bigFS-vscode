import * as assert from 'assert';
import { existsSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { readArchiveIndexTable, readEntryData } from '../../node/archiveFile';
import { buildNewMap } from '../../formats/map/mapBuilder';
import { parseMap } from '../../formats/map/mapFile';
import { decodeIniText, encodeWindows1252 } from '../../core/windows1252';
import { listMapCachePaths } from '../../formats/map/mapCache';
import { requireWithVscode } from './requireWithVscode';

class FakeUri {
  private constructor(
    readonly scheme: string,
    readonly path: string,
  ) {}

  get fsPath(): string {
    return this.path;
  }

  static file(fsPath: string): FakeUri {
    return new FakeUri('file', fsPath.replace(/\\/g, '/'));
  }

  static from({ scheme, path: at }: { scheme: string; path: string }): FakeUri {
    return new FakeUri(scheme, at);
  }

  static joinPath(base: FakeUri, ...parts: string[]): FakeUri {
    return new FakeUri(base.scheme, path.posix.join(base.path, ...parts));
  }

  toString(): string {
    return `${this.scheme}:${this.path}`;
  }
}

const picks: { label: string; target?: unknown }[][] = [];
let pickLabel = '';
let savePath = '';

const fakeVscode = {
  Uri: FakeUri,
  QuickPickItemKind: { Separator: -1 },
  window: {
    showQuickPick: async (items: { label: string }[]) => {
      picks.push(items);
      return items.find((item) => item.label.endsWith(pickLabel));
    },
    showWarningMessage: async () => 'Replace',
    showSaveDialog: async () => FakeUri.file(savePath),
    showErrorMessage: async () => undefined,
  },
  workspace: { workspaceFolders: [] },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { mapTarget, archivePolicy, listWorkspaceModTargets } = requireWithVscode(fakeVscode, () => ({
  mapTarget: {
    ...(require('../../services/map/writeNewMap') as typeof import('../../services/map/writeNewMap')),
    ...(require('../../features/map/mapTarget') as typeof import('../../features/map/mapTarget')),
  },
  archivePolicy: require('../../services/archives/archivePolicy') as typeof import('../../services/archives/archivePolicy'),
  listWorkspaceModTargets: (require('../../services/archives/listWorkspaceModTargets') as typeof import('../../services/archives/listWorkspaceModTargets')).listWorkspaceModTargets,
}));
/* eslint-enable @typescript-eslint/no-require-imports */

const MAP_BYTES = buildNewMap({
  width: 60,
  height: 60,
  border: 10,
  baseTexture: { name: 'GrassTest', width: 4 },
  baseHeight: 160,
  players: 0,
  weather: 0,
  mapName: 'Map:Test',
  factions: [],
  factionSides: new Map(),
});

const createArchives = (entries: Record<string, Uint8Array> = {}, isWriteDropped = false) => {
  const writes: { uri: FakeUri; content: Uint8Array }[][] = [];
  const root = { entryPath: '', archive: { rootPath: '/mod/Mod.big' } };
  const archive = { archivePath: 'C:/Mod/Mod.big', root };
  const nodeOf = (uri: FakeUri) => {
    const entryPath = uri.path.slice('/mod/Mod.big/'.length);

    return uri.path.startsWith('/mod/Mod.big/') && entries[entryPath] ? { path: uri.path, entryPath, archive: root.archive } : undefined;
  };
  const archives = {
    getSources: () => [
      { id: 'mod', kind: 'mod', base: false, external: false, baseUri: FakeUri.file('C:/Mod') },
      { id: 'game', kind: 'rotwk', base: true, external: true, baseUri: FakeUri.file('C:/Game') },
    ],
    getArchivesOf: (id: string) => (id === 'mod' ? [archive, { archivePath: 'C:/Mod/INI.big' }, { archivePath: 'C:/Mod/maps.big' }] : [{ archivePath: 'C:/Game/maps.big' }]),
    isReadOnlyUri: (uri: FakeUri) => /\/game\//i.test(uri.path) || /maps\.big$/i.test(uri.path),
    getArchiveByPath: (archivePath: string) => (archivePath === archive.archivePath ? archive : undefined),
    loadArchiveOf: async () => undefined,
    getNode: nodeOf,
    getFileContent: async (node: { path: string }) => entries[node.path.slice('/mod/Mod.big/'.length)],
    writeFiles: async (files: { uri: FakeUri; content: Uint8Array }[]) => {
      writes.push(files);
      for (const file of isWriteDropped ? [] : files) {
        entries[file.uri.path.slice('/mod/Mod.big/'.length)] = file.content;
      }
    },
    scanWorkspace: async () => undefined,
  };

  return { archives: archives as never, writes };
};

const WINNING_CACHE = encodeWindows1252(
  '; FILE: Maps\\MapCache.ini\r\n\r\nMapCache maps_5Cother_5Cother_2Emap\r\n  fileSize = 1\r\n  numPlayers = 1\r\nEND\r\n\r\n\r\n',
);

const createCacheSources = (winning: Uint8Array | undefined, win: { wins: boolean; suggestion?: string } = { wins: true }) => ({
  findWinningCache: async () => winning && { uri: FakeUri.file('C:/Game/maps.big/maps/mapcache.ini'), origin: 'ROTWK › maps.big', read: async () => winning },
  checkArchiveWins: () => win,
});

suite('Map target', () => {
  setup(() => {
    picks.length = 0;
  });

  test('the targets are the mod folders and the archives that did not come with the game, the last one first, each once', () => {
    const { archives } = createArchives();
    const last = { kind: 'archive' as const, fsPath: 'c:/mod/ini.big' };
    const targets = listWorkspaceModTargets(archives, last);

    assert.deepStrictEqual(
      targets.map((target) => `${target.kind} ${target.fsPath}`),
      ['archive c:/mod/ini.big', 'folder C:/Mod', 'archive C:/Mod/Mod.big'],
    );
  });

  test('picking an archive from the list makes it the target', async () => {
    const { archives } = createArchives();

    pickLabel = 'Mod.big';
    assert.deepStrictEqual(await mapTarget.askMapTarget('Generate Map', archives), { target: { kind: 'archive', fsPath: 'C:/Mod/Mod.big' }, addToMapCache: true });
    assert.ok(picks[0].some((item) => item.label.endsWith('Add to the map cache')), 'the list offers no Add to the map cache');
    assert.ok(picks[0].some((item) => item.label.endsWith('New Archive…')));
    assert.ok(!picks[0].some((item) => /maps\.big/i.test(item.label)), 'a game archive is offered');
  });

  test('a map goes into an archive at maps/<name>/ with its map.str and preview, in one save, the other records of its map.str kept', async () => {
    const strings = encodeWindows1252('Other:Key\n"Another map"\nEND\n', 0x3f);
    const { archives, writes } = createArchives({ 'maps/Valley/map.str': strings });
    const uri = await mapTarget.writeMapToArchive(archives, 'C:/Mod/Mod.big', { name: 'Valley', bytes: MAP_BYTES, map: parseMap(MAP_BYTES), hasPreview: true }, { confirmReplace: async () => true });

    assert.strictEqual(writes.length, 1);
    assert.deepStrictEqual(
      writes[0].map((file) => file.uri.path).sort(),
      ['/mod/Mod.big/maps/Valley/Valley.map', '/mod/Mod.big/maps/Valley/Valley_art.tga', '/mod/Mod.big/maps/Valley/map.str'],
    );
    assert.strictEqual(uri && 'uri' in uri ? uri.uri.path : undefined, '/mod/Mod.big/maps/Valley/Valley.map');
    const written = decodeIniText(writes[0].find((file) => file.uri.path.endsWith('map.str'))!.content);

    assert.ok(written.includes('Other:Key') && written.includes('Map:Test'), written);
  });

  test('a map already in the archive is kept when the user does not replace it, and a game archive is refused', async () => {
    const { archives, writes } = createArchives({ 'maps/Valley/Valley.map': MAP_BYTES });
    const files = { name: 'Valley', bytes: MAP_BYTES, map: parseMap(MAP_BYTES), hasPreview: false };

    assert.strictEqual(await mapTarget.writeMapToArchive(archives, 'C:/Mod/Mod.big', files, { confirmReplace: async () => false }), undefined);
    assert.strictEqual(writes.length, 0);
    await assert.rejects(mapTarget.writeMapToArchive(archives, 'C:/Game/maps.big', files, { confirmReplace: async () => true }), archivePolicy.ProtectedArchiveError);
  });

  test('a map that does not read back as written is refused, not taken for a save (key test)', async () => {
    const old = buildNewMap({ width: 70, height: 70, border: 10, baseTexture: { name: 'GrassTest', width: 4 }, baseHeight: 100, players: 0, weather: 0, mapName: 'Map:Valley', factions: [], factionSides: new Map() });
    const { archives, writes } = createArchives({ 'maps/Valley/Valley.map': old }, true);
    const files = { name: 'Valley', bytes: MAP_BYTES, map: parseMap(MAP_BYTES), hasPreview: false };

    await assert.rejects(mapTarget.writeMapToArchive(archives, 'C:/Mod/Mod.big', files, { confirmReplace: async () => true }), /reads back other bytes than were written/);
    assert.strictEqual(writes.length, 1);
  });

  test('the editors of the map written over close before the write, and one the user keeps open keeps the map there', async () => {
    const { archives, writes } = createArchives({ 'maps/Valley/Valley.map': MAP_BYTES });
    const files = { name: 'Valley', bytes: MAP_BYTES, map: parseMap(MAP_BYTES), hasPreview: false };
    const closed: string[] = [];
    const closeEditors = async (uri: FakeUri) => {
      closed.push(`${uri.path} after ${writes.length} writes`);
      return closed.length === 1;
    };

    assert.ok(await mapTarget.writeMapToArchive(archives, 'C:/Mod/Mod.big', files, { confirmReplace: async () => true, closeEditors: closeEditors as never }));
    assert.strictEqual(await mapTarget.writeMapToArchive(archives, 'C:/Mod/Mod.big', files, { confirmReplace: async () => true, closeEditors: closeEditors as never }), undefined);
    assert.deepStrictEqual(closed, ['/mod/Mod.big/maps/Valley/Valley.map after 0 writes', '/mod/Mod.big/maps/Valley/Valley.map after 1 writes']);
    assert.strictEqual(writes.length, 1);
  });

  test('a new archive outside every folder bigFS shows is made with the map in it, an existing one keeps its entries, and nothing is made before the save (key test)', async () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'bigfs-map-target-'));
    const archivePath = path.join(folder, 'My Mod.big');
    const { archives, writes } = createArchives();
    const files = { name: 'Valley', bytes: MAP_BYTES, map: parseMap(MAP_BYTES), hasPreview: true };

    try {
      pickLabel = 'New Archive…';
      savePath = archivePath;
      assert.deepStrictEqual(await mapTarget.askMapTarget('Save New Map', archives), { target: { kind: 'archive', fsPath: archivePath.replace(/\\/g, '/') }, addToMapCache: true });
      assert.ok(!existsSync(archivePath), 'New Archive… made a file before the map was written');

      const saved = await mapTarget.writeMapToArchive(archives, archivePath, files, { confirmReplace: async () => true });

      assert.deepStrictEqual(saved, { archivePath, entryPath: 'maps/Valley/Valley.map', cacheWarning: undefined });
      assert.strictEqual(writes.length, 0, 'the archive model was asked to write an archive it does not show');

      const index = await readArchiveIndexTable(archivePath);

      assert.deepStrictEqual(index.entries.map((entry) => entry.name).sort(), ['maps/Valley/Valley.map', 'maps/Valley/Valley_art.tga', 'maps/Valley/map.str']);
      assert.deepStrictEqual([...(await readEntryData(archivePath, index.entries.find((entry) => entry.name.endsWith('.map'))!))], [...MAP_BYTES]);

      await mapTarget.writeMapToArchive(archives, archivePath, { ...files, name: 'Ridge', hasPreview: false }, { confirmReplace: async () => true });
      assert.strictEqual((await readArchiveIndexTable(archivePath)).entries.length, 5);

      await assert.rejects(mapTarget.askMapTarget('Save New Map', archives), /already there\. Pick Choose Archive…/);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  test('New Archive… where the game keeps its own archives is refused before anything is made', async () => {
    const { archives } = createArchives();

    pickLabel = 'New Archive…';
    savePath = 'C:/Game/New.big';
    await assert.rejects(mapTarget.askMapTarget('Save New Map', archives), archivePolicy.ProtectedArchiveError);
    assert.ok(!existsSync(savePath));
  });

  test('a map saved into an archive takes its record into a copy of the winning MapCache.ini, in the same save (key test)', async () => {
    const { archives, writes } = createArchives();
    const files = { name: 'Valley', bytes: MAP_BYTES, map: parseMap(MAP_BYTES), hasPreview: false, cache: { sources: createCacheSources(WINNING_CACHE) as never, time: 0 } };
    const saved = await mapTarget.writeMapToArchive(archives, 'C:/Mod/Mod.big', files, { confirmReplace: async () => true });
    const cache = writes[0].find((file) => file.uri.path === '/mod/Mod.big/maps/MapCache.ini');

    assert.strictEqual(writes.length, 1);
    assert.ok(cache, 'no MapCache.ini in the save');
    assert.deepStrictEqual([...cache.content.subarray(0, WINNING_CACHE.length)], [...WINNING_CACHE]);
    assert.deepStrictEqual(listMapCachePaths(cache.content), ['maps\\other\\other.map', 'maps\\valley\\valley.map']);
    assert.strictEqual(saved?.cacheWarning, undefined);
  });

  test('an archive holding the map cache has the map\'s record rewritten, not added twice, and one losing its path names a winning name', async () => {
    const { archives, writes } = createArchives();
    const files = { name: 'Valley', bytes: MAP_BYTES, map: parseMap(MAP_BYTES), hasPreview: false, cache: { sources: createCacheSources(WINNING_CACHE) as never, time: 0 } };

    await mapTarget.writeMapToArchive(archives, 'C:/Mod/Mod.big', files, { confirmReplace: async () => true });
    const losing = { ...files, cache: { sources: createCacheSources(new Uint8Array(), { wins: false, suggestion: '!Mod.big' }) as never, time: 0 } };
    const saved = await mapTarget.writeMapToArchive(archives, 'C:/Mod/Mod.big', losing, { confirmReplace: async () => true });
    const cache = writes[1].find((file) => file.uri.path === '/mod/Mod.big/maps/MapCache.ini');

    assert.deepStrictEqual(listMapCachePaths(cache!.content), ['maps\\other\\other.map', 'maps\\valley\\valley.map']);
    assert.match(saved?.cacheWarning ?? '', /The MapCache\.ini in Mod\.big loses to the one in ROTWK › maps\.big, .* Rename the archive to !Mod\.big/);
  });

  test('a map cache that cannot be found or read is a warning beside the save, and the map still goes into the archive', async () => {
    const { archives, writes } = createArchives();
    const failing = { findWinningCache: async () => Promise.reject(new Error('game view broke')), checkArchiveWins: () => ({ wins: true }) };
    const files = { name: 'Valley', bytes: MAP_BYTES, map: parseMap(MAP_BYTES), hasPreview: false, cache: { sources: failing as never, time: 0 } };
    const saved = await mapTarget.writeMapToArchive(archives, 'C:/Mod/Mod.big', files, { confirmReplace: async () => true });

    assert.ok(writes[0].some((file) => file.uri.path.endsWith('Valley.map')));
    assert.ok(!writes[0].some((file) => /mapcache/i.test(file.uri.path)));
    assert.match(saved?.cacheWarning ?? '', /^The map was saved without a map cache entry: game view broke/);
  });

  test('with no map cache in the load order to copy, the map is saved without a record and says why', async () => {
    const { archives, writes } = createArchives();
    const files = { name: 'Valley', bytes: MAP_BYTES, map: parseMap(MAP_BYTES), hasPreview: false, cache: { sources: createCacheSources(undefined) as never, time: 0 } };
    const saved = await mapTarget.writeMapToArchive(archives, 'C:/Mod/Mod.big', files, { confirmReplace: async () => true });

    assert.ok(!writes[0].some((file) => /mapcache/i.test(file.uri.path)));
    assert.match(saved?.cacheWarning ?? '', /no MapCache\.ini in the load order to copy/);
  });

  test('a new archive outside every folder bigFS shows gets the map cache with the map\'s record', async () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'bigfs-map-cache-'));
    const archivePath = path.join(folder, 'My Mod.big');
    const { archives } = createArchives();
    const files = { name: 'Valley', bytes: MAP_BYTES, map: parseMap(MAP_BYTES), hasPreview: false, cache: { sources: createCacheSources(WINNING_CACHE) as never, time: 0 } };

    try {
      await mapTarget.writeMapToArchive(archives, archivePath, files, { confirmReplace: async () => true });
      await mapTarget.writeMapToArchive(archives, archivePath, files, { confirmReplace: async () => true });
      const index = await readArchiveIndexTable(archivePath);
      const cache = index.entries.find((entry) => entry.name === 'maps/MapCache.ini');

      assert.ok(cache, 'no MapCache.ini in the archive');
      assert.deepStrictEqual(listMapCachePaths(await readEntryData(archivePath, cache)), ['maps\\other\\other.map', 'maps\\valley\\valley.map']);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  test('the entry paths are the game\'s: the map, map.str and the preview in maps/<name>/', () => {
    assert.deepStrictEqual(mapTarget.getMapEntryPaths('Valley'), {
      map: 'maps/Valley/Valley.map',
      strings: 'maps/Valley/map.str',
      preview: 'maps/Valley/Valley_art.tga',
    });
  });
});
