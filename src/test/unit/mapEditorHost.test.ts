import * as assert from 'assert';
import type * as vscode from 'vscode';
import type { MapEditorProvider } from '../../features/map/mapEditorProvider';
import { buildNewMap } from '../../formats/map/mapBuilder';
import { parseMap, type MapFile } from '../../formats/map/mapFile';
import type { SnapshotDocument } from '../../platform/webview/snapshotEditor';
import type { FromMapPage } from '../../webview/map/protocol';
import { buildBlendTilePayload, buildMap, buildTerrainMap, type SynthBlendTiles } from './mapSynth';
import { requireWithVscode } from './requireWithVscode';
import { readRetailUsageFile } from '../../node/readRetailUsageFile';

class Uri {
  private constructor(
    public readonly scheme: string,
    public readonly path: string,
  ) {}

  public static parse(text: string): Uri {
    const [, scheme = '', path = ''] = /^([^:]*):(.*)$/.exec(text) ?? [];

    return new Uri(scheme, path);
  }

  public static file(fsPath: string): Uri {
    return new Uri('file', fsPath);
  }

  public get fsPath(): string {
    return this.path;
  }

  public static joinPath(base: Uri, ...segments: string[]): Uri {
    const parts = base.path.split('/');

    for (const segment of segments.flatMap((each) => each.split('/'))) {
      if (segment === '..') {
        parts.pop();
      } else {
        parts.push(segment);
      }
    }
    return new Uri(base.scheme, parts.join('/'));
  }

  public toString(): string {
    return `${this.scheme}:${this.path}`;
  }
}

class EventEmitter<T> {
  private readonly listeners: ((event: T) => void)[] = [];

  public readonly event = (listener: (event: T) => void) => {
    this.listeners.push(listener);
    return { dispose: () => undefined };
  };

  public fire(event: T): void {
    this.listeners.forEach((listener) => listener(event));
  }

  public dispose(): void {}
}

const subscribe = () => ({ dispose: () => undefined });

class TabInputCustom {
  public constructor(
    public readonly uri: Uri,
    public readonly viewType = 'bigfs.mapEditor',
  ) {}
}

class TabInputText {
  public constructor(public readonly uri: Uri) {}
}

type TabInput = TabInputCustom | TabInputText;

const TERRAIN_INI = 'Terrain GrassB\n  Texture = grassb.tga\nEnd\n';

const TGA_128 = Uint8Array.from({ length: 18 }, (_, at) => (at === 12 ? 128 : 0));

const createHost = () => {
  const files = new Map<string, Uint8Array>([['file:/ini/terrain.ini', new TextEncoder().encode(TERRAIN_INI)]]);
  const folders = new Map<string, string[]>();
  const unreadable = new Set<string>();
  const dropped = new Set<string>();
  const errors: string[] = [];
  const stored = new Map<string, unknown>();
  const commands: unknown[][] = [];
  const tabs: { input: TabInput }[] = [];
  const events: string[] = [];
  const missing = (uri: Uri) => Object.assign(new Error(`${uri.toString()} is not there`), { code: 'FileNotFound' });
  const api = {
    Uri,
    EventEmitter,
    TabInputCustom,
    TabInputText,
    Disposable: { from: subscribe },
    FilePermission: { Readonly: 1 },
    FileSystemError: { FileNotFound: missing },
    window: {
      registerCustomEditorProvider: subscribe,
      showErrorMessage: (message: string) => errors.push(message),
      showWarningMessage: async () => 'Replace',
      withProgress: async (_options: unknown, task: () => Promise<unknown>) => task(),
      tabGroups: {
        get all() {
          return [{ tabs }];
        },
        get activeTabGroup() {
          return { activeTab: tabs[0] };
        },
        close: async (closing: { input: TabInput }[]) => {
          for (const tab of closing) {
            events.push(`close ${tab.input.uri.toString()}`);
            tabs.splice(tabs.indexOf(tab), 1);
          }
          return true;
        },
      },
    },
    commands: {
      executeCommand: async (...args: unknown[]) => {
        commands.push(args);
        if (args[0] === 'workbench.action.revertAndCloseActiveEditor') {
          events.push(`revert and close ${tabs.shift()?.input.uri.toString()}`);
        } else if (args[0] === 'vscode.openWith') {
          events.push(`open ${String(args[1])}`);
        }
      },
    },
    ProgressLocation: { Notification: 15 },
    env: { clipboard: { readText: async () => '', writeText: async () => undefined } },
    workspace: {
      textDocuments: [],
      getConfiguration: () => ({ get: () => undefined }),
      onDidChangeConfiguration: subscribe,
      fs: {
        readFile: async (uri: Uri) => {
          if (unreadable.has(uri.toString())) {
            throw new Error('The file is locked');
          }

          const bytes = files.get(uri.toString());

          if (!bytes) {
            throw missing(uri);
          }
          return bytes;
        },
        writeFile: async (uri: Uri, bytes: Uint8Array) => {
          events.push(`write ${uri.toString()}`);
          if (!dropped.has(uri.toString())) {
            files.set(uri.toString(), bytes);
          }
        },
        createDirectory: async () => undefined,
        delete: async (uri: Uri) => void files.delete(uri.toString()),
        stat: async (uri: Uri) => {
          const bytes = files.get(uri.toString());

          if (!bytes) {
            throw missing(uri);
          }
          return { size: bytes.length, permissions: 0 };
        },
        readDirectory: async (uri: Uri) => (folders.get(uri.path) ?? []).map((name) => [name, 1]),
      },
    },
  };
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { Provider, generator } = requireWithVscode(api, () => {
    (require('../../game/mapgen/catalogue/retailUsageTable') as typeof import('../../game/mapgen/catalogue/retailUsageTable')).provideRetailUsageTable(() => readRetailUsageFile(process.cwd()));
    return {
      Provider: (require('../../features/map/mapEditorProvider') as typeof import('../../features/map/mapEditorProvider')).MapEditorProvider,
      generator: (require('../../game/mapgen/panelGenerator') as typeof import('../../game/mapgen/panelGenerator')).PANEL_GENERATOR,
    };
  });
  /* eslint-enable @typescript-eslint/no-require-imports */
  const index = {
    whenReady: async () => undefined,
    getNames: (keyword: string) => (keyword === 'Terrain' ? ['GrassB'] : []),
    findDefinitions: (keyword: string, name: string) =>
      keyword === 'Terrain' && name === 'GrassB' ? [{ uri: Uri.parse('file:/ini/terrain.ini'), line: 0, endLine: 2 }] : [],
    findMacro: () => undefined,
  };
  const locator = { read: async (path: string) => (path.toLowerCase().endsWith('grassb.tga') ? TGA_128 : undefined), revision: 0, getStackKey: () => 'one' };
  const memento = { get: (key: string) => stored.get(key), update: async (key: string, value: unknown) => void stored.set(key, value), keys: () => [...stored.keys()] };
  const provider: MapEditorProvider = new Provider(
    index as never,
    { getSchema: async () => undefined } as never,
    locator as never,
    Uri.parse('file:/extension') as unknown as vscode.Uri,
    memento as unknown as vscode.Memento,
  );
  const steps: { undo(): void; redo(): void }[] = [];

  provider.onDidChangeCustomDocument((event) => steps.push(event as unknown as { undo(): void; redo(): void }));

  const open = (bytes: Uint8Array | SnapshotDocument<MapFile>, path = '/work/maps/a/a.map') => {
    const posted: { kind: string; [key: string]: unknown }[] = [];
    let receive: (message: FromMapPage) => void = () => undefined;
    const panel = {
      active: true,
      webview: {
        options: {},
        html: '',
        cspSource: 'csp',
        asWebviewUri: (uri: Uri) => uri,
        postMessage: async (message: { kind: string }) => {
          posted.push(message);
          return true;
        },
        onDidReceiveMessage: (listener: (message: FromMapPage) => void) => {
          receive = listener;
          return subscribe();
        },
      },
      onDidDispose: subscribe,
      onDidChangeViewState: subscribe,
      reveal: () => undefined,
    };
    const document: SnapshotDocument<MapFile> =
      bytes instanceof Uint8Array
        ? { uri: Uri.parse(`file:${path}`) as unknown as vscode.Uri, snapshot: parseMap(bytes), isReadOnly: false, views: new Set(), dispose: () => undefined }
        : bytes;

    provider.resolveCustomEditor(document, panel as unknown as vscode.WebviewPanel);

    return {
      document,
      posted,
      panel,
      send: async (message: FromMapPage) => {
        receive(message);
        await new Promise((resolve) => setTimeout(resolve, 10));
      },
      take: () => posted.splice(0),
    };
  };

  const uri = (text: string) => Uri.parse(text) as unknown as vscode.Uri;

  return { uri, open, files, folders, unreadable, dropped, errors, stored, steps, provider, commands, tabs, events, generator };
};

const GRASS = { firstTile: 0, tileCount: 4, width: 2, name: 'GrassA' };

const buildBlendMap = (version = 18, params: Partial<SynthBlendTiles> = {}) =>
  buildTerrainMap(8, 8, [], [{ name: 'BlendTileData', version, payload: buildBlendTilePayload(version, { width: 8, height: 8, classes: [GRASS], ...params }) }]);

const openReady = async (host: ReturnType<typeof createHost>, bytes: Uint8Array | SnapshotDocument<MapFile> = buildBlendMap()) => {
  const page = host.open(bytes);

  await page.send({ kind: 'ready' } as FromMapPage);
  page.take();
  return page;
};

const kinds = (messages: { kind: string }[]) => messages.map((message) => message.kind);

suite('Map editor host', () => {
  test('an untitled map sets the context Ctrl+S saves it through, whichever element of its page has the focus (key test)', async () => {
    const host = createHost();
    const bytes = buildBlendMap();
    const untitled: SnapshotDocument<MapFile> = { uri: Uri.parse('untitled:Untitled-1.map') as unknown as vscode.Uri, snapshot: parseMap(bytes), isReadOnly: false, views: new Set(), dispose: () => undefined };
    const contexts = () => host.commands.filter(([command, key]) => command === 'setContext' && key === 'bigfs.map.isUntitledActive').map(([, , value]) => value);

    host.open(untitled);
    assert.deepStrictEqual(contexts(), [true]);
    host.open(bytes);
    assert.deepStrictEqual(contexts(), [true, false]);

    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { contributes } = require('../../../package.json') as { contributes: { keybindings: { command: string; key: string; when: string }[] } };
    const save = contributes.keybindings.find((binding) => binding.command === 'bigfs.map.saveMapTo' && binding.key === 'ctrl+s')!;

    assert.ok(save.when.includes('bigfs.map.isUntitledActive') && !save.when.includes('resourceScheme'), save.when);
  });

  test('a terrain patch is answered with its id, and no whole map follows as the body did not change', async () => {
    const host = createHost();
    const page = await openReady(host);

    await page.send({ kind: 'terrainPatch', id: 4, patch: { rect: { x: 0, y: 0, width: 2, height: 1 }, heights: [5, 6] }, label: 'Raise terrain' } as FromMapPage);

    const replies = page.take();

    assert.deepStrictEqual(kinds(replies).filter((kind) => kind !== 'mapCheckFacts'), ['terrainApplied']);
    assert.deepStrictEqual(replies[0], { kind: 'terrainApplied', id: 4 });
    assert.deepStrictEqual([...page.document.snapshot.heights!.samples.slice(0, 2)], [5, 6]);
    host.steps[0].undo();
    assert.deepStrictEqual(kinds(page.take()).filter((kind) => kind !== 'mapCheckFacts'), ['terrainPatch']);
  });

  test('an object edit, which changes the body, sends the whole map', async () => {
    const host = createHost();
    const page = await openReady(host);

    await page.send({ kind: 'edit', edit: { kind: 'objectAdd', template: 'TreeA', x: 5, y: 5 } } as FromMapPage);
    assert.ok(kinds(page.take()).includes('map'));
  });

  test('a refused terrain patch says why and puts back the cells it named', async () => {
    const host = createHost();
    const page = await openReady(host);

    await page.send({ kind: 'terrainPatch', id: 7, patch: { rect: { x: 0, y: 0, width: 2, height: 1 }, blends: [900, 0] }, label: 'Paint' } as FromMapPage);

    const replies = page.take();
    const applied = replies.find((message) => message.kind === 'terrainApplied');
    const restore = replies.find((message) => message.kind === 'terrainPatch');

    assert.strictEqual(applied?.id, 7);
    assert.match(String(applied?.error), /blend record 900, the map holds 0/);
    assert.deepStrictEqual(restore?.rect, { x: 0, y: 0, width: 2, height: 1 });
    assert.deepStrictEqual(host.steps, []);
  });

  test('a patch whose stroke the editor sent terrain during is answered with its cells as the map holds them', async () => {
    const host = createHost();
    const page = await openReady(host);
    const other = await openReady(host, page.document);
    const rect = { x: 2, y: 2, width: 2, height: 1 };

    await other.send({ kind: 'terrainPatch', id: 1, patch: { rect: { x: 3, y: 2, width: 2, height: 2 }, heights: [400, 400, 400, 400] }, sequence: 1 } as FromMapPage);

    const during = page.take().find((message) => message.kind === 'terrainPatch');

    assert.strictEqual(during?.sequence, 2);
    await page.send({ kind: 'terrainPatch', id: 2, patch: { rect, heights: [9, 9] }, sequence: 1 } as FromMapPage);

    const replies = page.take();
    const answer = replies.find((message) => message.kind === 'terrainPatch');

    assert.deepStrictEqual(kinds(replies).filter((kind) => kind !== 'mapCheckFacts'), ['terrainApplied', 'terrainPatch']);
    assert.deepStrictEqual(answer?.rect, { x: 1, y: 1, width: 4, height: 3 });
    assert.deepStrictEqual(Array.from(answer?.heights as ArrayLike<number>).slice(4, 8), [0, 9, 9, 400]);
    assert.strictEqual(answer?.sequence, 3);
    await page.send({ kind: 'terrainPatch', id: 3, patch: { rect, heights: [8, 8] }, sequence: 3 } as FromMapPage);
    assert.deepStrictEqual(kinds(page.take()).filter((kind) => kind !== 'mapCheckFacts'), ['terrainApplied']);
  });

  test("an edit with an id is answered after the map it made, and a refused one with the reason", async () => {
    const host = createHost();
    const page = await openReady(host);

    await page.send({ kind: 'edit', id: 3, edit: { kind: 'objectAdd', template: 'TreeA', x: 5, y: 5, isNumbered: true } } as FromMapPage);

    const applied = kinds(page.take()).filter((kind) => kind !== 'mapCheckFacts');

    assert.deepStrictEqual(applied.slice(-2), ['map', 'editApplied']);
    await page.send({ kind: 'edit', id: 4, edit: { kind: 'objectDelete', index: 0, uniqueID: 'TreeA 9' } } as FromMapPage);

    const refused = page.take();

    assert.deepStrictEqual(refused.find((message) => message.kind === 'editApplied'), {
      kind: 'editApplied',
      id: 4,
      error: 'The edit was refused: No object holds the uniqueID TreeA 9 any more',
    });
  });

  test("saved map brushes keep another window's and those this bigFS cannot read, and drop only those the page removed", async () => {
    const host = createHost();
    const brush = (name: string, template = 'TreeA') => ({ version: 2, name, rows: [{ template, weight: 50 }] });
    const future = { version: 9, name: 'Future', layers: ['a newer form'] };

    host.stored.set('bigfs.map.brushes', [brush('Forest'), brush('Rocks'), future, 42, { ...brush('Shrubs'), sway: 'kept' }]);

    const page = host.open(buildBlendMap());

    await page.send({ kind: 'ready' } as FromMapPage);

    const opened = page.take();
    const sent = opened.find((message) => message.kind === 'brushes')?.brushes as { name: string }[];

    assert.deepStrictEqual(sent.map((each) => each.name), ['Forest', 'Rocks', 'Shrubs']);
    assert.match(String(opened.find((message) => message.kind === 'notice')?.message), /2 stored map brushes could not be read/);
    host.stored.set('bigfs.map.brushes', [...(host.stored.get('bigfs.map.brushes') as unknown[]), brush('Desert')]);
    await page.send({ kind: 'saveBrushes', brushes: [brush('Forest', 'TreeB'), sent[2]] } as FromMapPage);

    const stored = host.stored.get('bigfs.map.brushes') as { name?: string; sway?: string; rows?: { template: string }[] }[];

    assert.deepStrictEqual(stored.map((entry) => entry?.name ?? entry), ['Forest', 'Future', 42, 'Shrubs', 'Desert']);
    assert.strictEqual(stored[0].rows?.[0].template, 'TreeB');
    assert.strictEqual(stored[3].sway, 'kept');
    assert.deepStrictEqual(
      (page.take().find((message) => message.kind === 'brushes')?.brushes as { name: string }[]).map((each) => each.name),
      ['Forest', 'Shrubs', 'Desert'],
    );
  });

  test('a map brush saved with a texture part is stored and sent back with it', async () => {
    const host = createHost();
    const page = host.open(buildBlendMap());
    const texture = { textures: [{ name: 'ForestFloor', weight: 60 }], edge: 'soft', radiusScale: 1 };

    await page.send({ kind: 'ready' } as FromMapPage);
    page.take();
    await page.send({ kind: 'saveBrushes', brushes: [{ name: 'Forest', rows: [], options: {}, texture }] } as unknown as FromMapPage);

    const stored = host.stored.get('bigfs.map.brushes') as { texture?: unknown }[];
    const sent = page.take().find((message) => message.kind === 'brushes')?.brushes as { texture?: unknown }[];

    assert.deepStrictEqual(stored[0].texture, texture);
    assert.deepStrictEqual(sent[0].texture, texture);
  });

  test('map brushes kept under the scatter palettes key load, and the first save moves them to the brushes key', async () => {
    const host = createHost();

    host.stored.set('bigfs.map.scatterPalettes', [{ version: 2, name: 'Forest', rows: [{ template: 'TreeA' }] }]);

    const page = host.open(buildBlendMap());

    await page.send({ kind: 'ready' } as FromMapPage);
    assert.deepStrictEqual((page.take().find((message) => message.kind === 'brushes')?.brushes as { name: string }[]).map((each) => each.name), ['Forest']);
    await page.send({ kind: 'saveBrushes', brushes: [{ name: 'Forest', rows: [{ template: 'TreeA' }], options: {} }, { name: 'Rocks', rows: [], options: {} }] } as FromMapPage);
    assert.deepStrictEqual((host.stored.get('bigfs.map.brushes') as { name: string }[]).map((each) => each.name), ['Forest', 'Rocks']);
    assert.strictEqual((host.stored.get('bigfs.map.scatterPalettes') as unknown[]).length, 1);
  });

  test('map.str is written beside the map, and one too big or unreadable is left as it is', async () => {
    const host = createHost();
    const page = await openReady(host, buildMap());
    const strings = 'file:/work/maps/a/map.str';
    const notices = () => page.take().filter((message) => message.kind === 'notice').map((message) => String(message.message));

    await page.send({ kind: 'saveMapStrings', name: 'Fords', description: 'Two rivers' } as FromMapPage);
    assert.match(new TextDecoder().decode(host.files.get(strings)), /"Fords"/);
    assert.deepStrictEqual(notices().slice(-1), ['Wrote map.str']);

    const big = new Uint8Array(4 * 1024 * 1024 + 1).fill(0x41);

    host.files.set(strings, big);
    await page.send({ kind: 'saveMapStrings', name: 'Other', description: '' } as FromMapPage);
    assert.strictEqual(host.files.get(strings), big);
    assert.match(notices().join(' '), /map.str is over 4 MB, more than this editor reads, so it was left as it is/);

    host.unreadable.add(strings);
    await page.send({ kind: 'saveMapStrings', name: 'Other', description: '' } as FromMapPage);
    assert.strictEqual(host.files.get(strings), big);
    assert.match(notices().join(' '), /map.str could not be read, so it was left as it is: The file is locked/);
  });

  test('beside a map in a game install neither map.str nor the preview is written', async () => {
    const host = createHost();

    host.folders.set('/work', ['lotrbfme.exe']);

    const page = await openReady(host);

    await page.send({ kind: 'saveMapStrings', name: 'Fords', description: '' } as FromMapPage);
    await page.send({ kind: 'savePreview' } as FromMapPage);
    assert.strictEqual(host.files.has('file:/work/maps/a/map.str'), false);
    assert.strictEqual(host.files.has('file:/work/maps/a/a_art.tga'), false);
    assert.strictEqual(page.take().filter((message) => message.kind === 'notice' && /read-only/.test(String(message.message))).length, 2);
  });

  const openSaveOver = (host: ReturnType<typeof createHost>, TargetInput: typeof TabInputCustom | typeof TabInputText = TabInputCustom) => {
    const target = 'file:/work/maps/Valley/Valley.map';
    const build = (ground: string) =>
      buildNewMap({ width: 60, height: 60, border: 10, baseTexture: { name: ground, width: 4 }, baseHeight: 160, players: 0, weather: 0, mapName: 'Map:Valley', factions: [], factionSides: new Map() });
    const untitled: SnapshotDocument<MapFile> = {
      uri: Uri.parse('untitled:Untitled-1.map') as unknown as vscode.Uri,
      snapshot: parseMap(build('GrassGenerated')),
      isReadOnly: false,
      views: new Set(),
      dispose: () => undefined,
    };

    host.stored.set('bigfs.map.baseSetup', { hasPreview: false });
    host.files.set(target, build('GrassBefore'));
    host.open(build('GrassBefore'), '/work/maps/Valley/Valley.map');
    host.open(untitled);
    host.tabs.push({ input: new TabInputCustom(untitled.uri as unknown as Uri) }, { input: new TargetInput(Uri.parse(target)) });

    const save = () =>
      host.provider.saveMapTo(
        untitled.uri,
        { archives: { isReadOnlyUri: () => false } as never, workspaceState: { get: () => undefined, update: async () => undefined } as never },
        { name: 'Valley', target: { kind: 'folder', fsPath: '/work' } },
      );

    return { target, save };
  };

  test('saving an untitled map over a map open in another editor closes that editor before the write, so the map opened after is the one written (key test)', async () => {
    for (const TargetInput of [TabInputCustom, TabInputText]) {
      const host = createHost();
      const { target, save } = openSaveOver(host, TargetInput);
      const saved = await save();

      assert.strictEqual(String(saved), target);
      assert.deepStrictEqual(host.events, [`close ${target}`, `write ${target}`, 'write file:/work/maps/Valley/map.str', 'revert and close untitled:Untitled-1.map', `open ${target}`]);
      assert.strictEqual(parseMap(host.files.get(target)!).blendTiles?.textureClasses[0]?.name, 'GrassGenerated');
    }
  });

  test('a save over a map whose write does not land says so, and the untitled map stays open', async () => {
    const host = createHost();
    const { target, save } = openSaveOver(host);

    host.dropped.add(target);
    assert.strictEqual(await save(), undefined);
    assert.deepStrictEqual(host.events, [`close ${target}`, `write ${target}`]);
    assert.match(host.errors.join('\n'), /The map was not saved: .*reads back other bytes than were written/);
    assert.deepStrictEqual(
      host.tabs.map((tab) => tab.input.uri.toString()),
      ['untitled:Untitled-1.map'],
    );
  });

  test("the page's policy lets it show the thumbnails it draws as data: URLs, and a terrain type's thumbnail is answered (key test)", async () => {
    const host = createHost();
    const page = await openReady(host);
    const policy = /Content-Security-Policy" content="([^"]*)"/.exec(page.panel.webview.html)?.[1] ?? '';

    assert.match(policy, /img-src data:/);
    assert.match(policy, /default-src 'none'/);

    await page.send({ kind: 'loadTextureThumbnails', names: ['GrassB'] } as FromMapPage);

    const reply = page.take().find((message) => message.kind === 'textureThumbnail');

    assert.deepStrictEqual([reply?.name, reply?.image, typeof reply?.missing], ['GrassB', undefined, 'string']);
  });

  test('a picked map brush\'s types are answered with their images and their widths, the map left as it is; the stroke adding the class is one undo step and its image is not sent again (key test)', async () => {
    const host = createHost();
    const page = await openReady(host);

    await page.send({ kind: 'prepareTerrainTypes', widths: ['GrassB', 'Nowhere'], textures: ['GrassB'] } as FromMapPage);

    const prepared = page.take();
    const widths = prepared.filter((message) => message.kind === 'textureClassWidth');
    const images = prepared.filter((message) => message.kind === 'terrainTypeTexture');

    assert.deepStrictEqual(
      images.map((message) => [message.name, message.path, message.bytes?.constructor]),
      [['GrassB', 'art/terrain/grassb.tga', Uint8Array]],
    );

    assert.deepStrictEqual(
      widths.map(({ name, width, refusal }) => [name, width, typeof refusal]).sort(),
      [
        ['GrassB', 2, 'undefined'],
        ['Nowhere', undefined, 'string'],
      ],
    );
    assert.strictEqual(host.steps.length, 0, 'arming a map brush changes nothing');

    await page.send({
      kind: 'terrainPatch',
      id: 5,
      patch: { rect: { x: 0, y: 0, width: 1, height: 1 }, tiles: [4 << 2] },
      label: 'Paint Meadow',
      edits: [{ kind: 'textureClassAdd', name: 'GrassB', width: 2, firstTile: 4 }],
    } as FromMapPage);

    const replies = page.take();

    assert.deepStrictEqual(replies.find((message) => message.kind === 'terrainApplied'), { kind: 'terrainApplied', id: 5 });
    assert.deepStrictEqual(
      replies.filter((message) => message.kind === 'terrainTexture'),
      [],
      'the page holds the image sent ahead',
    );
    assert.strictEqual(host.steps.length, 1);
    assert.deepStrictEqual(page.document.snapshot.blendTiles!.textureClasses.map((entry) => entry.name), ['GrassA', 'GrassB']);
    host.steps[0].undo();
    assert.deepStrictEqual(page.document.snapshot.blendTiles!.textureClasses.map((entry) => entry.name), ['GrassA']);

    await page.send({ kind: 'loadTerrainTextures' } as FromMapPage);
    page.take();
    await page.send({
      kind: 'terrainPatch',
      id: 6,
      patch: { rect: { x: 0, y: 0, width: 1, height: 1 }, tiles: [4 << 2] },
      label: 'Paint Meadow',
      edits: [{ kind: 'textureClassAdd', name: 'GrassB', width: 2, firstTile: 4 }],
    } as FromMapPage);
    assert.deepStrictEqual(
      page.take().filter((message) => message.kind === 'terrainTexture').map((message) => [message.textureClass, message.name]),
      [[1, 'GrassB']],
    );
  });

  test('Add texture sends the type\'s image ahead of its class', async () => {
    const host = createHost();
    const page = await openReady(host);

    await page.send({ kind: 'addTextureClass', name: 'GrassB' } as FromMapPage);

    const replies = page.take();
    const image = replies.findIndex((message) => message.kind === 'terrainTypeTexture' && message.name === 'GrassB');

    assert.ok(image >= 0 && image < replies.findIndex((message) => message.kind === 'terrainClasses'), kinds(replies).join(', '));
    assert.ok(!replies.some((message) => message.kind === 'terrainTexture'), 'not sent again with the class');
  });

  test('a stroke whose class the map adds at another tile is refused, and the page gets the classes back with its cells', async () => {
    const host = createHost();
    const page = await openReady(host);

    await page.send({
      kind: 'terrainPatch',
      id: 6,
      patch: { rect: { x: 0, y: 0, width: 1, height: 1 }, tiles: [8 << 2] },
      label: 'Paint Meadow',
      edits: [{ kind: 'textureClassAdd', name: 'GrassB', width: 2, firstTile: 8 }],
    } as FromMapPage);

    const replies = page.take();

    assert.match(String(replies.find((message) => message.kind === 'terrainApplied')?.error), /painted from tile 8, but the map adds it at tile 4/);
    assert.deepStrictEqual(
      (replies.find((message) => message.kind === 'terrainClasses')?.textureClasses as { name: string }[]).map((entry) => entry.name),
      ['GrassA'],
    );
    assert.ok(replies.some((message) => message.kind === 'terrainPatch'), 'the cells put back');
    assert.strictEqual(host.steps.length, 0);
  });

  test('Add texture adds the class at the width its texture gives, and an old map refuses it as painting does', async () => {
    const host = createHost();
    const page = await openReady(host);

    await page.send({ kind: 'addTextureClass', name: 'GrassB' } as FromMapPage);

    const classes = page.take().find((message) => message.kind === 'terrainClasses')?.textureClasses as { name: string; width: number }[];

    assert.deepStrictEqual(classes.map(({ name, width }) => [name, width]), [['GrassA', 2], ['GrassB', 2]]);
    assert.strictEqual(host.steps.length, 1);

    const old = await openReady(host, buildBlendMap(8));

    await old.send({ kind: 'addTextureClass', name: 'GrassB' } as FromMapPage);

    const refused = old.take();

    assert.match(String(refused.find((message) => message.kind === 'notice')?.message), /too old to edit terrain/);
    assert.match(String(refused.find((message) => message.kind === 'textureClassWidth' && message.name === 'GrassB')?.refusal), /too old to edit terrain/);
    assert.strictEqual(host.steps.length, 1);
  });
});

suite("Map editor host: a generated map's map.ini", () => {
  const BEGIN = '; >>> bigFS cliff spray: written by Generate, replaced when it runs again';
  const partOf = (name: string) => `${BEGIN}\nObject ${name}\nEnd\n; <<< bigFS cliff spray\n`;
  const OWN = 'Object Mine\nEnd\n';
  const MAP = '/work/maps/a/a.map';
  const INI = 'file:/work/maps/a/map.ini';

  type Host = ReturnType<typeof createHost>;

  const openSaved = async (part: string | undefined, earlier: string | undefined = partOf('Earlier')) => {
    const host = createHost();
    const bytes = buildBlendMap();

    host.files.set(`file:${MAP}`, bytes);
    host.files.set(INI, Buffer.from(`${OWN}${earlier ?? ''}`));
    host.generator.build = () => ({ bytes, map: parseMap(bytes), report: 'built', ...(part && { mapIni: part }) });

    const document = await host.provider.openCustomDocument(host.uri(`file:${MAP}`), {} as never);
    const page = await openReady(host, document);

    return { host, document, page };
  };
  const generate = async (page: { posted: { kind: string; [key: string]: unknown }[]; send(message: FromMapPage): Promise<void> }) => {
    const answers = () => page.posted.filter((message) => message.kind === 'createDone');
    const before = answers().length;

    await page.send({ kind: 'createGenerate', settings: { seed: 1, players: 2 } } as unknown as FromMapPage);
    while (answers().length === before) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.ok(answers().at(-1)?.isGenerated, String(answers().at(-1)?.report));
  };
  const readIni = (host: Host, at = INI) => Buffer.from(host.files.get(at) ?? []).toString();

  test('key: revert after Generate leaves map.ini as it is on the next save', async function () {
    this.timeout(60_000);
    const { host, document, page } = await openSaved(partOf('Generated'));

    await generate(page);
    await host.provider.revertCustomDocument(document);
    await host.provider.saveCustomDocument(document);
    assert.strictEqual(readIni(host), `${OWN}${partOf('Earlier')}`);
  });

  test('key: an undone Generate puts the earlier part back with the next save', async function () {
    this.timeout(60_000);
    for (const [part, earlier] of [[partOf('Generated'), partOf('Earlier')], [undefined, partOf('Earlier')], [partOf('Generated'), undefined]]) {
      const { host, document, page } = await openSaved(part, earlier);

      host.files.set(INI, Buffer.from(`${OWN}${earlier ?? ''}`));
      await generate(page);
      await host.provider.saveCustomDocument(document);
      assert.strictEqual(readIni(host), `${OWN}${part ?? ''}`);
      host.steps[0].undo();
      await host.provider.saveCustomDocument(document);
      assert.strictEqual(readIni(host), `${OWN}${earlier ?? ''}`);
    }
  });

  test('key: a map opened from its backup still saves the part Generate made, and deleting the backup deletes it', async function () {
    this.timeout(60_000);
    const { host, document, page } = await openSaved(partOf('Generated'));

    await generate(page);

    const backup = await host.provider.backupCustomDocument(document, { destination: host.uri('file:/backups/one') });
    const reopened = await host.provider.openCustomDocument(host.uri(`file:${MAP}`), { backupId: backup.id } as never);

    await host.provider.saveCustomDocument(reopened);
    assert.strictEqual(readIni(host), `${OWN}${partOf('Generated')}`);

    host.files.set(INI, Buffer.from(OWN));
    const untitled = await host.provider.openCustomDocument(host.uri('untitled:Untitled-1.map'), { backupId: backup.id } as never);

    await host.provider.saveCustomDocumentAs(untitled, host.uri('file:/other/b.map'));
    assert.strictEqual(readIni(host, 'file:/other/map.ini'), partOf('Generated'));

    backup.delete();
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepStrictEqual([...host.files.keys()].filter((key) => key.startsWith('file:/backups/')), []);
  });

  test('key: Save As of a saved map takes its part along, the regenerated one before any save', async function () {
    this.timeout(60_000);
    const { host, document, page } = await openSaved(partOf('Generated'));

    host.files.set('file:/other/map.ini', Buffer.from('Object Theirs\nEnd\n'));
    await host.provider.saveCustomDocumentAs(document, host.uri('file:/other/b.map'));
    assert.strictEqual(readIni(host, 'file:/other/map.ini'), `Object Theirs\nEnd\n${partOf('Earlier')}`);
    await generate(page);
    await host.provider.saveCustomDocumentAs(document, host.uri('file:/other/b.map'));
    assert.strictEqual(readIni(host, 'file:/other/map.ini'), `Object Theirs\nEnd\n${partOf('Generated')}`);
    assert.strictEqual(readIni(host), `${OWN}${partOf('Earlier')}`, "the original map's file changed");
  });

  test('key: after a Generate with no part, a copy of the map is given none', async function () {
    this.timeout(60_000);
    const { host, document, page } = await openSaved(undefined);

    await generate(page);
    await host.provider.saveCustomDocumentAs(document, host.uri('file:/other/b.map'));
    assert.strictEqual(host.files.has('file:/other/map.ini'), false);
    const readMapIniOf = (host.provider as unknown as { readMapIniOf(of: unknown): Promise<string | undefined> }).readMapIniOf.bind(host.provider);

    assert.strictEqual(await readMapIniOf(document), OWN);
  });
});
