import * as assert from 'assert';
import { writeSprayIni } from '../../game/mapgen/world/sprayIni';
import path from 'path';
import { parseMap } from '../../formats/map/mapFile';
import { DEFAULT_BASE_SETUP } from '../../game/mapgen/baseSetup';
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

const dialog = {
  name: 'Valley' as string | undefined,
  pick: 'Mod.big',
  picksFirst: [] as string[],
  lists: [] as { label: string }[][],
  errors: [] as string[],
  warnings: [] as string[],
  folderFiles: new Map<string, Uint8Array>(),
  isWriteDropped: false,
  unreadable: new Set<string>(),
  unwritable: new Set<string>(),
  shipped: new Set<string>(),
  directories: new Map<string, string[]>(),
};

const fakeVscode = {
  Uri: FakeUri,
  QuickPickItemKind: { Separator: -1 },
  window: {
    showInputBox: async () => dialog.name,
    showQuickPick: async (items: { label: string }[]) => {
      const pick = dialog.picksFirst.shift() ?? dialog.pick;

      dialog.lists.push(items);
      return items.find((item) => item.label.endsWith(pick));
    },
    showWarningMessage: async (message: string, ...rest: unknown[]) => {
      if (!rest.length) {
        dialog.warnings.push(message);
      }
      return 'Replace';
    },
    showErrorMessage: async (message: string) => void dialog.errors.push(message),
    showOpenDialog: async () => [FakeUri.file('C:/Game/maps.big')],
  },
  workspace: {
    workspaceFolders: [],
    fs: {
      stat: async (uri: FakeUri) => {
        if (!dialog.folderFiles.has(uri.path)) {
          throw new Error('not there');
        }
        return {};
      },
      createDirectory: async () => undefined,
      readDirectory: async (uri: FakeUri) => (dialog.directories.get(uri.path) ?? []).map((name) => [name, 1]),
      readFile: async (uri: FakeUri) => {
        if (dialog.unreadable.has(uri.path)) {
          throw Object.assign(new Error('locked'), { code: 'NoPermissions' });
        }
        const bytes = dialog.folderFiles.get(uri.path);

        if (!bytes) {
          throw Object.assign(new Error('not there'), { code: 'FileNotFound' });
        }
        return bytes;
      },
      writeFile: async (uri: FakeUri, content: Uint8Array) => {
        if (dialog.unwritable.has(uri.path)) {
          throw new Error('disk full');
        }
        void (dialog.isWriteDropped || dialog.folderFiles.set(uri.path, content));
      },
    },
  },
  Disposable: class {
    constructor(private readonly onDispose: () => void) {}
    dispose() {
      this.onDispose();
    }
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { newMap } = requireWithVscode(fakeVscode, () => ({
  newMap: require('../../features/map/newMap') as typeof import('../../features/map/newMap'),
}));
/* eslint-enable @typescript-eslint/no-require-imports */

const SOURCES = {
  listTerrainTypes: () => ['Cliff01', 'GrassMeadow'],
  terrain: {
    readTerrainBlock: async (name: string) => (name === 'GrassMeadow' ? ['Terrain GrassMeadow', '  Texture = grass.tga', 'End'] : undefined),
    readFile: async () => undefined,
  },
  facts: {
    readObject: async () => undefined,
    readPlayerTemplate: async () => undefined,
    listPlayerTemplates: () => [],
    listObjectNames: () => [],
    readGameData: async () => undefined,
    findMacro: () => undefined,
  },
};

const createArchives = () => {
  const writes: { uri: FakeUri; content: Uint8Array }[][] = [];
  const held = new Map<string, Uint8Array>();
  const root = { entryPath: '', archive: { rootPath: '/mod/Mod.big' } };
  const archive = { archivePath: 'C:/Mod/Mod.big', root };
  const archives = {
    getSources: () => [
      { id: 'mod', kind: 'mod', base: false, external: false, baseUri: FakeUri.file('C:/Mod') },
      { id: 'game', kind: 'rotwk', base: true, external: true, baseUri: FakeUri.file('C:/Game') },
    ],
    getArchivesOf: (id: string) => (id === 'mod' ? [archive] : [{ archivePath: 'C:/Game/maps.big' }]),
    isReadOnlyUri: (uri: FakeUri) => /\/game\//i.test(uri.path) || dialog.shipped.has(uri.path),
    getArchiveByPath: (archivePath: string) => (archivePath === archive.archivePath ? archive : undefined),
    loadArchiveOf: async () => undefined,
    getNode: (uri: FakeUri) => (held.has(uri.path) ? { path: uri.path } : undefined),
    getFileContent: async (node: { path: string }) => held.get(node.path),
    writeFiles: async (files: { uri: FakeUri; content: Uint8Array }[]) => {
      writes.push(files);
      files.forEach((file) => held.set(file.uri.path, file.content));
    },
    scanWorkspace: async () => undefined,
  };

  return { archives: archives as never, writes };
};

const WINNING_CACHE = Uint8Array.from('; FILE: Maps\MapCache.ini\r\n\r\nMapCache maps_5Cother_5Cother_2Emap\r\n  numPlayers = 1\r\nEND\r\n\r\n', (char) => char.charCodeAt(0));

const createCacheSources = (winning: Uint8Array | null = WINNING_CACHE) => {
  const reads: string[] = [];

  return {
    reads,
    mapCache: {
      findWinningCache: async (near?: FakeUri) =>
        winning && {
          uri: FakeUri.file('C:/Game/maps.big/maps/mapcache.ini'),
          origin: 'ROTWK › maps.big',
          read: async () => {
            reads.push(near?.path ?? '');
            return winning;
          },
        },
      checkArchiveWins: () => ({ wins: true }),
    },
  };
};

const listCachedMaps = (bytes: Uint8Array | undefined): string[] => [...Buffer.from(bytes ?? []).toString('latin1').matchAll(/^MapCache (\S+)/gm)].map((found) => found[1]);

const createMemento = () => {
  const held = new Map<string, unknown>();

  return { get: <T>(key: string) => held.get(key) as T, update: async (key: string, value: unknown) => void held.set(key, value), keys: () => [...held.keys()] };
};

suite('Map New Map', () => {
  setup(() => {
    dialog.name = 'Valley';
    dialog.errors.length = 0;
    dialog.warnings.length = 0;
    dialog.lists.length = 0;
    dialog.picksFirst = [];
    dialog.folderFiles.clear();
    dialog.isWriteDropped = false;
    dialog.unreadable.clear();
    dialog.unwritable.clear();
    dialog.shipped.clear();
    dialog.directories.clear();
  });

  test('a base setup builds its blank map: the size, the base texture, the height and a start per player', async () => {
    const setup = { ...DEFAULT_BASE_SETUP, width: 300, length: 200, border: 20, players: 3, baseHeight: 200 };
    const map = parseMap(await newMap.buildBlankMap(setup, SOURCES as never));
    const starts = map.objects.filter((object) => /^Player_\d+_Start$/.test(String(object.properties.entries.find((entry) => entry.key === 'waypointName')?.value.value)));

    assert.deepStrictEqual([map.heights?.width, map.heights?.height, map.heights?.border], [300, 200, 20]);
    assert.strictEqual(map.blendTiles?.textureClasses[0]?.name, 'GrassMeadow');
    assert.strictEqual(starts.length, 3);
    assert.deepStrictEqual(map.problems, []);
  });

  test('a picked base texture lays the ground, and a size past the cap is refused with its reason', async () => {
    const map = parseMap(await newMap.buildBlankMap({ ...DEFAULT_BASE_SETUP, width: 200, length: 200, baseTexture: 'cliff01' }, SOURCES as never));

    assert.strictEqual(map.blendTiles?.textureClasses[0]?.name, 'Cliff01');
    await assert.rejects(newMap.buildBlankMap({ ...DEFAULT_BASE_SETUP, width: 1510 }, SOURCES as never), /1500/);
  });

  test('an untitled map takes the first Untitled-<n>.map no editor holds', () => {
    const taken = new Set(['untitled:Untitled-1.map', 'untitled:Untitled-2.map']);

    assert.strictEqual(newMap.createUntitledMapUri((uri) => taken.has(uri.toString())).toString(), 'untitled:Untitled-3.map');
  });

  test('saving into a mod archive writes the map, map.str and the preview at maps/<name>/ and remembers the target', async () => {
    const { archives, writes } = createArchives();
    const workspaceState = createMemento();
    const bytes = await newMap.buildBlankMap({ ...DEFAULT_BASE_SETUP, width: 120, length: 120, players: 0 }, SOURCES as never);

    dialog.pick = 'Mod.big';
    const uri = await newMap.saveMapToTarget('Save New Map', 'My Map', () => ({ bytes, map: parseMap(bytes) }), { hasPreview: true }, { archives, workspaceState } as never);

    assert.strictEqual(uri && 'uri' in uri ? uri.uri.path : undefined, '/mod/Mod.big/maps/Valley/Valley.map');
    assert.deepStrictEqual(writes[0].map((file) => file.uri.path).sort(), [
      '/mod/Mod.big/maps/Valley/Valley.map',
      '/mod/Mod.big/maps/Valley/Valley_art.tga',
      '/mod/Mod.big/maps/Valley/map.str',
    ]);
    assert.deepStrictEqual(workspaceState.get('bigfs.map.lastTarget'), { kind: 'archive', fsPath: 'C:/Mod/Mod.big' });
  });

  test('saving into a folder writes maps/<name>/ below it, without the preview when the setup leaves it out', async () => {
    const { archives } = createArchives();
    const bytes = await newMap.buildBlankMap({ ...DEFAULT_BASE_SETUP, width: 120, length: 120, players: 0 }, SOURCES as never);

    dialog.pick = 'Mod';
    const uri = await newMap.saveMapToTarget('Save New Map', 'My Map', () => ({ bytes, map: parseMap(bytes) }), { hasPreview: false }, { archives, workspaceState: createMemento() } as never);

    assert.strictEqual(uri && 'uri' in uri ? uri.uri.path : undefined, 'C:/Mod/maps/Valley/Valley.map');
    assert.deepStrictEqual([...dialog.folderFiles.keys()].sort(), ['C:/Mod/maps/Valley/Valley.map', 'C:/Mod/maps/Valley/map.str']);
  });

  test('key: a generated map with sea cliffs saves its map.ini beside it, keeping what the file held, and one without takes the part out again', async () => {
    const { archives } = createArchives();
    const bytes = await newMap.buildBlankMap({ ...DEFAULT_BASE_SETUP, width: 120, length: 120, players: 0 }, SOURCES as never);
    const save = (mapIni: string | undefined) => newMap.saveMapToTarget('Save New Map', 'My Map', () => ({ bytes, map: parseMap(bytes) }), { hasPreview: false, mapIni }, { archives, workspaceState: createMemento() } as never);
    const read = () => Buffer.from(dialog.folderFiles.get('C:/Mod/maps/Valley/map.ini') ?? []).toString('latin1');
    const own = 'Weather\nEnd\n';

    dialog.pick = 'Mod';
    dialog.folderFiles.set('C:/Mod/maps/Valley/map.ini', Buffer.from(own));
    await save(writeSprayIni([{ proxy: 'ParticleSysProxy', delay: 2, kind: 'cloud' }]));
    assert.ok(read().startsWith(own) && read().includes('Object ParticleSysProxy'));
    await save(undefined);
    assert.strictEqual(read(), own);
  });

  test('saving into a folder adds the map to a copy of the winning cache beside its map folder, and saving again rewrites its record (key test)', async () => {
    const { archives } = createArchives();
    const { mapCache, reads } = createCacheSources();
    const bytes = await newMap.buildBlankMap({ ...DEFAULT_BASE_SETUP, width: 120, length: 120, players: 2 }, SOURCES as never);
    const save = () => newMap.saveMapToTarget('Save New Map', 'My Map', () => ({ bytes, map: parseMap(bytes) }), { hasPreview: false }, { archives, workspaceState: createMemento(), mapCache } as never);

    dialog.pick = 'Mod';
    await save();
    const first = dialog.folderFiles.get('C:/Mod/maps/MapCache.ini');

    assert.deepStrictEqual(listCachedMaps(first), ['maps_5Cother_5Cother_2Emap', 'maps_5Cvalley_5Cvalley_2Emap']);
    assert.deepStrictEqual([...first!.subarray(0, WINNING_CACHE.length)], [...WINNING_CACHE]);
    assert.deepStrictEqual(reads, ['C:/Mod'], "the winning cache was not read from the folder's load order");

    await save();
    assert.deepStrictEqual(listCachedMaps(dialog.folderFiles.get('C:/Mod/maps/MapCache.ini')), ['maps_5Cother_5Cother_2Emap', 'maps_5Cvalley_5Cvalley_2Emap']);
    assert.strictEqual(reads.length, 1, "the folder's own cache was replaced by a new copy");
    assert.deepStrictEqual(dialog.warnings, []);
  });

  test('a map in the user data folder gets no MapCache.ini, as the game caches those maps itself, and no warning', async () => {
    const { archives } = createArchives();
    const { mapCache } = createCacheSources();
    const bytes = await newMap.buildBlankMap({ ...DEFAULT_BASE_SETUP, width: 120, length: 120, players: 2 }, SOURCES as never);
    const userData = 'C:/Profile/AppData/Roaming/My The Lord of the Rings, The Rise of the Witch-king Files';
    const given = { name: 'Valley', target: { kind: 'folder' as const, fsPath: userData } };

    await newMap.saveMapToTarget('Save New Map', 'My Map', () => ({ bytes, map: parseMap(bytes) }), { hasPreview: false }, { archives, workspaceState: createMemento(), mapCache } as never, given);

    assert.ok(dialog.folderFiles.has(`${userData}/maps/Valley/Valley.map`));
    assert.ok(![...dialog.folderFiles.keys()].some((key) => /mapcache/i.test(key)), 'a MapCache.ini was written in the user data folder');
    assert.deepStrictEqual(dialog.warnings, []);

    const lookalike = 'C:/Profile/Documents/My Mod Files';

    await newMap.saveMapToTarget('Save New Map', 'My Map', () => ({ bytes, map: parseMap(bytes) }), { hasPreview: false }, { archives, workspaceState: createMemento(), mapCache } as never, { ...given, target: { kind: 'folder', fsPath: lookalike } });
    assert.ok(dialog.folderFiles.has(`${lookalike}/maps/MapCache.ini`));
  });

  test('Add to the map cache turned off in the list writes no record, is kept for the workspace and told to the pages, and the next save list starts off (key test)', async () => {
    const { archives } = createArchives();
    const bytes = await newMap.buildBlankMap({ ...DEFAULT_BASE_SETUP, width: 120, length: 120, players: 2 }, SOURCES as never);
    const forName = () => ({ bytes, map: parseMap(bytes) });
    const workspaceState = createMemento();
    const told: boolean[] = [];
    const sources = { archives, workspaceState, mapCache: createCacheSources().mapCache, onMapCacheChoice: (isOn: boolean) => void told.push(isOn) };
    const cacheRow = (list: { label: string }[]) => list.find((item) => item.label.endsWith('Add to the map cache'))!.label;

    dialog.pick = 'Mod';
    dialog.picksFirst = ['Add to the map cache'];
    await newMap.saveMapToTarget('Save New Map', 'My Map', forName, { hasPreview: false }, sources as never);
    assert.strictEqual(dialog.lists.length, 2);
    assert.match(cacheRow(dialog.lists[0]), /pass-filled/);
    assert.match(cacheRow(dialog.lists[1]), /circle-large-outline/);
    assert.ok(!dialog.folderFiles.has('C:/Mod/maps/MapCache.ini'), 'a record was written with Add to the map cache off');
    assert.strictEqual(workspaceState.get('bigfs.map.addToMapCache'), false);
    assert.deepStrictEqual(told, [false]);

    await newMap.saveMapToTarget('Save New Map', 'My Map', forName, { hasPreview: false }, sources as never);
    assert.match(cacheRow(dialog.lists[2]), /circle-large-outline/, 'the next save list forgot the choice');
    assert.ok(!dialog.folderFiles.has('C:/Mod/maps/MapCache.ini'));
    assert.deepStrictEqual(told, [false], 'an unchanged choice was told again');
  });

  test('without a cache to copy the folder save warns and writes none', async () => {
    const { archives } = createArchives();
    const bytes = await newMap.buildBlankMap({ ...DEFAULT_BASE_SETUP, width: 120, length: 120, players: 2 }, SOURCES as never);
    const forName = () => ({ bytes, map: parseMap(bytes) });

    dialog.pick = 'Mod';

    await newMap.saveMapToTarget('Save New Map', 'My Map', forName, { hasPreview: false }, { archives, workspaceState: createMemento(), mapCache: createCacheSources(null).mapCache } as never);
    assert.ok(!dialog.folderFiles.has('C:/Mod/maps/MapCache.ini'), 'a cache of the new map alone was written');
    assert.match(dialog.warnings[0] ?? '', /without a map cache entry: no MapCache\.ini in the load order/);
  });

  test('a folder cache that does not read is left as it is: the map saves, nothing replaces the cache, and the save warns (key test)', async () => {
    const { archives } = createArchives();
    const bytes = await newMap.buildBlankMap({ ...DEFAULT_BASE_SETUP, width: 120, length: 120, players: 2 }, SOURCES as never);
    const held = Uint8Array.from([1, 2, 3]);

    dialog.pick = 'Mod';
    dialog.folderFiles.set('C:/Mod/maps/MapCache.ini', held);
    dialog.unreadable.add('C:/Mod/maps/MapCache.ini');
    const saved = await newMap.saveMapToTarget('Save New Map', 'My Map', () => ({ bytes, map: parseMap(bytes) }), { hasPreview: false }, { archives, workspaceState: createMemento(), mapCache: createCacheSources().mapCache } as never);

    assert.ok(saved && dialog.folderFiles.has('C:/Mod/maps/Valley/Valley.map'));
    assert.strictEqual(dialog.folderFiles.get('C:/Mod/maps/MapCache.ini'), held, 'the cache that did not read was replaced');
    assert.match(dialog.warnings[0] ?? '', /^The map was saved without a map cache entry: locked/);
  });

  test('a cache the game shipped is never written over, and the map still saves (key test)', async () => {
    const { archives } = createArchives();
    const bytes = await newMap.buildBlankMap({ ...DEFAULT_BASE_SETUP, width: 120, length: 120, players: 2 }, SOURCES as never);

    dialog.pick = 'Mod';
    dialog.shipped.add('C:/Mod/maps/MapCache.ini');
    const saved = await newMap.saveMapToTarget('Save New Map', 'My Map', () => ({ bytes, map: parseMap(bytes) }), { hasPreview: false }, { archives, workspaceState: createMemento(), mapCache: createCacheSources().mapCache } as never);

    assert.ok(saved && dialog.folderFiles.has('C:/Mod/maps/Valley/Valley.map'));
    assert.ok(!dialog.folderFiles.has('C:/Mod/maps/MapCache.ini'), 'a shipped cache was written');
    assert.match(dialog.warnings[0] ?? '', /a file the game shipped/);
  });

  test('a cache that fails to write after the map was written is a warning, not a failed save', async () => {
    const { archives } = createArchives();
    const bytes = await newMap.buildBlankMap({ ...DEFAULT_BASE_SETUP, width: 120, length: 120, players: 2 }, SOURCES as never);

    dialog.pick = 'Mod';
    dialog.unwritable.add('C:/Mod/maps/MapCache.ini');
    const saved = await newMap.saveMapToTarget('Save New Map', 'My Map', () => ({ bytes, map: parseMap(bytes) }), { hasPreview: false }, { archives, workspaceState: createMemento(), mapCache: createCacheSources().mapCache } as never);

    assert.ok(saved, 'the save was reported failed');
    assert.deepStrictEqual(dialog.errors, []);
    assert.match(dialog.warnings[0] ?? '', /^The map was saved without a map cache entry: disk full/);
  });

  test('a cache written loose in a game folder warns that it wins over every archive\'s', async () => {
    const { archives } = createArchives();
    const bytes = await newMap.buildBlankMap({ ...DEFAULT_BASE_SETUP, width: 120, length: 120, players: 2 }, SOURCES as never);

    dialog.pick = 'Mod';
    dialog.directories.set('C:/Mod', ['lotrbfme2ep1.exe', 'Maps.big']);
    await newMap.saveMapToTarget('Save New Map', 'My Map', () => ({ bytes, map: parseMap(bytes) }), { hasPreview: false }, { archives, workspaceState: createMemento(), mapCache: createCacheSources().mapCache } as never);

    assert.ok(dialog.folderFiles.has('C:/Mod/maps/MapCache.ini'));
    assert.match(dialog.warnings[0] ?? '', /loose in the game folder: from now on it wins over every archive's MapCache\.ini/);
  });

  test('a write that does not land says the map was not saved and returns no map, so the untitled map stays open (key test)', async () => {
    const { archives } = createArchives();
    const workspaceState = createMemento();
    const bytes = await newMap.buildBlankMap({ ...DEFAULT_BASE_SETUP, width: 120, length: 120, players: 0 }, SOURCES as never);

    dialog.pick = 'Mod';
    dialog.isWriteDropped = true;
    const saved = await newMap.saveMapToTarget('Save New Map', 'My Map', () => ({ bytes, map: parseMap(bytes) }), { hasPreview: false }, { archives, workspaceState } as never);

    assert.strictEqual(saved, undefined);
    assert.strictEqual(dialog.errors.length, 1);
    assert.match(dialog.errors[0], /^The map was not saved: .*Valley\.map reads back other bytes than were written/);
    assert.strictEqual(workspaceState.get('bigfs.map.lastTarget'), undefined);
  });

  test("a game's own archive is never offered, a write the policy refuses says so, and a cancelled name writes nothing", async () => {
    const { archives, writes } = createArchives();

    const bytes = await newMap.buildBlankMap({ ...DEFAULT_BASE_SETUP, width: 120, length: 120, players: 0 }, SOURCES as never);
    const forName = () => ({ bytes, map: parseMap(bytes) });

    dialog.pick = 'maps.big';
    assert.strictEqual(await newMap.saveMapToTarget('Save New Map', 'My Map', forName, { hasPreview: true }, { archives, workspaceState: createMemento() } as never), undefined);
    assert.strictEqual(writes.length, 0);

    dialog.pick = 'Choose Archive…';
    assert.strictEqual(await newMap.saveMapToTarget('Save New Map', 'My Map', forName, { hasPreview: true }, { archives, workspaceState: createMemento() } as never), undefined);
    assert.strictEqual(writes.length, 0);
    assert.strictEqual(dialog.errors.length, 1);
    assert.match(dialog.errors[0], /^The map was not saved: /);

    dialog.name = undefined;
    dialog.pick = 'Mod.big';
    assert.strictEqual(await newMap.saveMapToTarget('Save New Map', 'My Map', forName, { hasPreview: true }, { archives, workspaceState: createMemento() } as never), undefined);
    assert.strictEqual(writes.length, 0);
  });

  test('a map is first offered under its own name, My Map for an untitled one', async () => {
    const titled = parseMap(await newMap.buildBlankMap({ ...DEFAULT_BASE_SETUP, width: 120, length: 120, players: 0 }, SOURCES as never, 'Map:Rohan Fields'));
    const untitled = parseMap(await newMap.buildBlankMap({ ...DEFAULT_BASE_SETUP, width: 120, length: 120, players: 0 }, SOURCES as never));

    assert.strictEqual(newMap.suggestMapName(titled), 'Rohan Fields');
    assert.strictEqual(newMap.suggestMapName(untitled), 'My Map');
  });
});
