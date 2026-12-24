import * as assert from 'assert';
import type * as vscode from 'vscode';
import { createAptMovie } from '../../formats/apt/aptCreate';
import { CHARACTER_SIGNATURE } from '../../formats/apt/aptMovie';
import type { AptDocument } from '../../features/apt/aptDocument';
import type { AptEditorProvider } from '../../features/apt/aptEditorProvider';
import { Image, buildConst } from './aptSynth';
import { requireWithVscode } from './requireWithVscode';

class Uri {
  private constructor(
    public readonly scheme: string,
    public readonly path: string,
    public readonly query: string,
  ) {}

  public static from(parts: { scheme: string; path?: string; query?: string }): Uri {
    return new Uri(parts.scheme, parts.path ?? '', parts.query ?? '');
  }

  public static parse(text: string): Uri {
    const [, scheme = '', path = '', query = ''] = /^([^:]*):([^?]*)\??(.*)$/.exec(text) ?? [];

    return new Uri(scheme, path, decodeURIComponent(query));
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
    return new Uri(base.scheme, parts.join('/'), '');
  }

  public toString(): string {
    return `${this.scheme}:${this.path}${this.query ? `?${encodeURIComponent(this.query)}` : ''}`;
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

const createVscode = () => {
  const files = new Map<string, Uint8Array>();
  const providers = new Map<string, vscode.FileSystemProvider>();
  const missing = (uri: Uri) => new Error(`${uri.toString()} is not there`);

  return {
    files,
    providers,
    api: {
      Uri,
      EventEmitter,
      Disposable: class {
        public static from = subscribe;
        public dispose(): void {}
      },
      FileType: { File: 1, Directory: 2 },
      FileChangeType: { Changed: 1 },
      FilePermission: { Readonly: 1 },
      FileSystemError: {
        FileNotFound: missing,
        Unavailable: (message: string) => new Error(message),
        NoPermissions: (message: string) => new Error(message),
      },
      languages: {
        createDiagnosticCollection: () => ({
          set: () => undefined,
          delete: () => undefined,
          dispose: () => undefined,
        }),
        registerCodeLensProvider: subscribe,
      },
      commands: { registerCommand: subscribe },
      window: { registerCustomEditorProvider: subscribe },
      workspace: {
        textDocuments: [],
        registerFileSystemProvider: (scheme: string, provider: vscode.FileSystemProvider) => {
          providers.set(scheme, provider);
          return subscribe();
        },
        createFileSystemWatcher: () => ({
          onDidCreate: subscribe,
          onDidChange: subscribe,
          onDidDelete: subscribe,
          dispose: () => undefined,
        }),
        onDidOpenTextDocument: subscribe,
        onDidChangeTextDocument: subscribe,
        onDidCloseTextDocument: subscribe,
        save: async () => undefined,
        fs: {
          readFile: async (uri: Uri) => {
            const bytes = files.get(uri.toString());

            if (!bytes) {
              throw missing(uri);
            }
            return bytes;
          },
          writeFile: async (uri: Uri, bytes: Uint8Array) => void files.set(uri.toString(), bytes),
          delete: async (uri: Uri) => {
            if (!files.delete(uri.toString())) {
              throw missing(uri);
            }
          },
          stat: async (uri: Uri) => {
            if (!files.has(uri.toString())) {
              throw missing(uri);
            }
            return { mtime: 1 };
          },
          readDirectory: async () => [],
        },
      },
    },
  };
};

const MOVIE = 'file:/mod/Menu.apt';
const TEXTURE = 'file:/mod/art/textures/apt_menu_1.tga';

const buildOverlappingScripts = () => {
  const apt = new Image();

  apt.writeU8(...Array.from('Apt Data:7\x1a\0', (c) => c.charCodeAt(0)));
  apt.align();

  const code = apt.writeU8(...new Array<number>(3000).fill(0x07), 0x00);

  apt.align();

  const actions = Array.from({ length: 3000 }, (_, index) => apt.writeU32(1, code + index));
  const items = apt.writeU32(...actions);
  const frames = apt.writeU32(actions.length, items);
  const characters = apt.writeU32(0);
  const movie = apt.writeU32(9, CHARACTER_SIGNATURE, 1, frames, 0, 1, characters);

  apt.writeU32(800, 600, 33, 0, 0, 0, 0, 0);
  apt.patch(characters, movie);
  return { apt: apt.build(), constFile: buildConst(movie, []) };
};

const createFixture = (
  movie: { apt: Uint8Array; constFile: Uint8Array } = createAptMovie({
    width: 100,
    height: 100,
    exports: [],
  }),
) => {
  const stub = createVscode();

  stub.files.set(MOVIE, Buffer.from(movie.apt));
  stub.files.set('file:/mod/Menu.const', Buffer.from(movie.constFile));

  const modules = requireWithVscode(stub.api, () => ({
    /* eslint-disable @typescript-eslint/no-require-imports */
    document: require('../../features/apt/aptDocument') as typeof import('../../features/apt/aptDocument'),
    provider: require('../../features/apt/aptEditorProvider') as typeof import('../../features/apt/aptEditorProvider'),
    textView: require('../../features/apt/aptTextView') as typeof import('../../features/apt/aptTextView'),
    /* eslint-enable @typescript-eslint/no-require-imports */
  }));
  const locator = { read: async () => undefined, readGamePath: async () => undefined };
  const tools = {
    use: () => async (bytes: Uint8Array) => ({
      levels: [{ width: 1, height: 1, pixels: bytes }],
    }),
  };
  const open = (): Promise<AptDocument> =>
    modules.document.AptDocument.open(
      Uri.parse(MOVIE) as unknown as vscode.Uri,
      locator as never,
      tools as never,
    );

  return { ...stub, modules, locator, tools, open };
};

const openInEditor = async (
  fixture: ReturnType<typeof createFixture>,
): Promise<{ provider: AptEditorProvider; document: AptDocument; close: () => void }> => {
  const archiveModel = { onDidChangeArchive: subscribe, onDidScan: subscribe };
  const game = {
    gameLanguage: { onDidChange: subscribe },
    settings: { renderBlock: () => '' },
  };
  const provider = new fixture.modules.provider.AptEditorProvider(
    fixture.tools as never,
    fixture.locator as never,
    archiveModel as never,
    Uri.parse('file:/extension') as unknown as vscode.Uri,
    game as never,
  );
  const document = await fixture.open();
  let close = () => {};
  const panel = {
    webview: {
      asWebviewUri: (uri: Uri) => uri,
      postMessage: async () => true,
      onDidReceiveMessage: subscribe,
      cspSource: '',
    },
    onDidDispose: (listener: () => void) => {
      close = listener;
      return subscribe();
    },
  };

  await provider.resolveCustomEditor(document, panel as never);
  return { provider, document, close: () => close() };
};

suite('APT document', () => {
  test('the text view shows an edit made in the visual editor, under a later mtime', async () => {
    const fixture = createFixture();
    const { provider, document, close } = await openInEditor(fixture);
    const view = fixture.providers.get(fixture.modules.textView.TEXT_SCHEME)!;
    const uri = fixture.modules.textView.getTextUri(document.uri);
    const read = async () => new TextDecoder().decode(await view.readFile(uri));
    const before = await read();
    let { mtime } = await view.stat(uri);

    const isLater = async () => {
      const next = (await view.stat(uri)).mtime;
      const wasLater = next > mtime;

      mtime = next;
      return wasLater;
    };

    assert.doesNotMatch(before, /640/);

    await provider.edit(document, { kind: 'screen', width: 640, height: 480 });
    assert.match(await read(), /640/);
    assert.ok(await isLater());

    close();
    assert.doesNotMatch(await read(), /640/);
    assert.ok(await isLater());
  });

  const openSlowPicture = async () => {
    const fixture = createFixture();
    const { provider, document } = await openInEditor(fixture);
    const source = await document.addTexture(1, 1, Uint8Array.of(10, 20, 30, 255));
    const read = document.readBeside.bind(document);
    const steps: vscode.CustomDocumentEditEvent<AptDocument>[] = [];

    document.readBeside = async (path) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return read(path);
    };
    provider.onDidChangeCustomDocument((step) => steps.push(step as vscode.CustomDocumentEditEvent<AptDocument>));

    const duplicate = () => provider.edit(document, { kind: 'duplicateCharacter', id: source });

    return { fixture, provider, document, steps, duplicate };
  };

  test('overlapping edits run one after the other, and a save waits for them', async () => {
    const { fixture, provider, document, duplicate } = await openSlowPicture();
    const edits = [duplicate(), duplicate()];

    await provider.saveCustomDocument(document);

    const dat = new TextDecoder().decode(fixture.files.get('file:/mod/Menu.dat'));

    for (const { character } of await Promise.all(edits)) {
      assert.match(dat, new RegExp(`^${character}=`, 'm'));
    }
  });

  test('an undo waits for the edit that is running', async () => {
    const { document, steps, duplicate } = await openSlowPicture();
    const readDat = () => new TextDecoder().decode(document.files.get('Menu.dat'));
    const before = readDat();

    await duplicate();

    const running = duplicate();

    await Promise.all([steps[0].undo(), running]);
    assert.strictEqual(readDat(), before);
  });

  test('Save As is refused, as the files beside a movie are named after it', async () => {
    const fixture = createFixture();
    const { provider, document } = await openInEditor(fixture);

    await assert.rejects(
      provider.saveCustomDocumentAs(document),
      /Save As is not available/,
    );
    assert.deepStrictEqual([...fixture.files.keys()].sort(), [
      'file:/mod/Menu.apt',
      'file:/mod/Menu.const',
    ]);
  });

  test('a shape added in the text view is saved with its geometry', async () => {
    for (const isOpen of [false, true]) {
      const fixture = createFixture();
      const editor = isOpen ? await openInEditor(fixture) : undefined;

      if (!editor) {
        await openInEditor(fixture).then(({ close }) => close());
      }

      const view = fixture.providers.get(fixture.modules.textView.TEXT_SCHEME)!;
      const uri = fixture.modules.textView.getTextUri(Uri.parse(MOVIE) as unknown as vscode.Uri);
      const text = new TextDecoder().decode(await view.readFile(uri));
      const id = text.match(/^character /gm)!.length;

      await view.writeFile(
        uri,
        new TextEncoder().encode(`${text}character ${id} shape bounds=0,0,4,4 geometry=${id}\n`),
        { create: false, overwrite: true },
      );
      assert.ok(fixture.files.has(`file:/mod/Menu_geometry/${id}.ru`), isOpen ? 'open' : 'closed');
    }
  });

  test('a duplicated image has its own .dat line and texture', async () => {
    const fixture = createFixture();
    const { provider, document } = await openInEditor(fixture);
    const source = await document.addTexture(1, 1, Uint8Array.of(10, 20, 30, 255));
    const { character } = await provider.edit(document, { kind: 'duplicateCharacter', id: source });
    const dat = new TextDecoder().decode(await document.readBeside('Menu.dat'));

    assert.match(dat, new RegExp(`^${character}=0 0 1 1`, 'm'));
    assert.deepStrictEqual(
      await document.readBeside(`art/textures/apt_menu_${character}.tga`),
      await document.readBeside(`art/textures/apt_menu_${source}.tga`),
    );
  });

  test('a texture added again after an undo is drawn from its new bytes', async () => {
    const document = await createFixture().open();
    const before = document.snapshot();
    const drawn = async () =>
      Object.values((await document.build()).textures).map((texture) => texture.pixels);

    await document.addTexture(1, 1, Uint8Array.of(10, 20, 30, 255));

    const [first] = await drawn();

    document.restore(before);
    await document.addTexture(1, 1, Uint8Array.of(90, 80, 70, 255));

    const [second] = await drawn();

    assert.ok(first && second);
    assert.notDeepStrictEqual(second, first);
    assert.strictEqual(second, document.files.get('art/textures/apt_menu_1.tga'));
  });

  test('a texture added, saved and undone is deleted by the next save', async () => {
    const fixture = createFixture();
    const document = await fixture.open();
    const before = document.snapshot();

    await document.addTexture(1, 1, Uint8Array.of(10, 20, 30, 255));
    await document.save();
    assert.ok(fixture.files.has(TEXTURE));

    document.restore(before);
    await document.save();
    assert.ok(!fixture.files.has(TEXTURE));
  });

  test('Revert File then Save keeps the files an earlier save wrote', async () => {
    const fixture = createFixture();
    const { provider, document, close } = await openInEditor(fixture);

    await document.addTexture(1, 1, Uint8Array.of(10, 20, 30, 255));
    await document.save();

    const saved = new Map(fixture.files);

    assert.ok(saved.has(TEXTURE));
    close();
    await provider.revertCustomDocument(document);
    await document.save();
    assert.deepStrictEqual([...fixture.files.keys()].sort(), [...saved.keys()].sort());
    for (const [key, bytes] of saved) {
      assert.deepStrictEqual(fixture.files.get(key), bytes, `${key} is as the save wrote it`);
    }
  });

  test('a shape not beside the movie is read from its own geometry folder, never another movie\'s', async () => {
    const fixture = createFixture();
    const { EntryLocator } = requireWithVscode(
      fixture.api,
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      () => require('../../services/entryLocator') as typeof import('../../services/entryLocator'),
    );
    const hold = (path: string, text: string) => {
      const uri = Uri.parse(`file:/game/${path}`);

      fixture.files.set(uri.toString(), Buffer.from(text));
      return { winner: { ref: { kind: 'loose', uri } } };
    };
    const folder = (name: string, node: object) => ({ children: new Map([[name, node]]) });
    const others = hold('other_geometry/1.ru', 'other');
    const own = hold('menu_geometry/2.ru', 'own');
    const gameView = {
      onDidChange: subscribe,
      getRoot: async () => ({
        children: new Map([
          ['other_geometry', folder('1.ru', others)],
          ['menu_geometry', folder('2.ru', own)],
        ]),
      }),
      getNames: async () => new Map([['1.ru', others], ['2.ru', own]]),
    };
    const locator = new EntryLocator(
      { whenReady: async () => undefined, onDidChangeArchive: subscribe } as never,
      gameView as never,
    );
    const document = await fixture.modules.document.AptDocument.open(
      Uri.parse(MOVIE) as unknown as vscode.Uri,
      locator,
      fixture.tools as never,
    );

    assert.strictEqual(await document.readBeside('Menu_geometry/1.ru'), undefined);
    assert.strictEqual(String(await document.readBeside('Menu_geometry/2.ru')), 'own');
  });

  test('scripts that start inside one another are not each decoded in full', async () => {
    const overlapping = buildOverlappingScripts();
    const { movie } = await (await createFixture(overlapping).open()).build();
    const decoded = Object.values(movie.code ?? {}).reduce((sum, code) => sum + code.length, 0);

    assert.ok(decoded > 3000, 'the first scripts are decoded');
    assert.ok(decoded <= 2 * overlapping.apt.length, `${decoded} instructions decoded`);
    assert.strictEqual(Object.keys(movie.behaviours).length, 3000);
  });
});
