import * as assert from 'assert';
import type * as vscode from 'vscode';
import { createAptMovie } from '../../formats/apt/aptCreate';
import { parseDat, parseRu } from '../../formats/apt/aptGeometry';
import { parseAptMovie, parseConst } from '../../formats/apt/aptMovie';
import type { AptMovie } from '../../formats/apt/aptMovie';
import { decodeTga } from '../../formats/texture/textureTools';
import type { AptDocument } from '../../features/apt/aptDocument';
import type { RecordChange } from '../../features/apt/aptDocumentEdits';
import type { PlaceAt } from '../../webview/apt/protocol';
import { requireWithVscode } from './requireWithVscode';

class Uri {
  private constructor(public readonly scheme: string, public readonly path: string) {}

  public get fsPath(): string {
    return this.path;
  }

  public static file(path: string): Uri {
    return new Uri('file', path);
  }

  public static parse(text: string): Uri {
    const [, scheme, path] = /^([^:]*):(.*)$/.exec(text)!;

    return new Uri(scheme, path);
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

const createFixture = () => {
  const files = new Map<string, Uint8Array>();
  const messages: string[] = [];
  const picks: { fsPath: string }[] = [];
  const missing = (uri: Uri) => new Error(`${uri.toString()} is not there`);
  const api = {
    Uri,
    FileType: { File: 1, Directory: 2 },
    EventEmitter: class {},
    TabInputCustom: class {},
    window: {
      showInformationMessage: async (text: string) => void messages.push(text),
      showWarningMessage: async (text: string) => void messages.push(text),
      showQuickPick: async (items: { target?: { fsPath: string } }[]) => {
        picks.push(items[0].target!);
        return items[0];
      },
    },
    workspace: {
      save: async () => undefined,
      fs: {
        readFile: async (uri: Uri) => {
          const bytes = files.get(uri.toString());

          if (!bytes) {
            throw missing(uri);
          }
          return bytes;
        },
        writeFile: async (uri: Uri, bytes: Uint8Array) => void files.set(uri.toString(), Buffer.from(bytes)),
        createDirectory: async () => undefined,
        delete: async (uri: Uri) => void files.delete(uri.toString()),
        stat: async (uri: Uri) => {
          if (!files.has(uri.toString())) {
            throw missing(uri);
          }
          return {};
        },
        readDirectory: async (folder: Uri) => {
          const prefix = `${folder.toString()}/`;
          const names = new Map<string, number>();

          for (const key of files.keys()) {
            if (key.startsWith(prefix)) {
              const [first, ...rest] = key.slice(prefix.length).split('/');

              names.set(first, rest.length ? 2 : 1);
            }
          }
          return [...names];
        },
      },
    },
  };
  const put = (folder: string, name: string, exports: string[] = []) => {
    const made = createAptMovie({ width: 800, height: 600, exports });

    files.set(`file:${folder}/${name}.apt`, Buffer.from(made.apt));
    files.set(`file:${folder}/${name}.const`, Buffer.from(made.constFile));
    files.set(`file:${folder}/${name}.dat`, Buffer.from(made.dat));
  };
  const modules = requireWithVscode(api, () => ({
    /* eslint-disable @typescript-eslint/no-require-imports */
    document: require('../../features/apt/aptDocument') as typeof import('../../features/apt/aptDocument'),
    add: require('../../features/apt/aptAdd') as typeof import('../../features/apt/aptAdd'),
    exports: require('../../features/apt/aptExports') as typeof import('../../features/apt/aptExports'),
    edits: require('../../features/apt/aptDocumentEdits') as typeof import('../../features/apt/aptDocumentEdits'),
    /* eslint-enable @typescript-eslint/no-require-imports */
  }));
  const open = (path: string): Promise<AptDocument> =>
    modules.document.AptDocument.open(
      Uri.file(path) as unknown as vscode.Uri,
      { read: async () => undefined, readGamePath: async () => undefined } as never,
      { use: () => async () => ({ levels: [] }) } as never,
    );
  const steps: { undo(): void; redo(): void }[] = [];
  const record: RecordChange = async (document, _label, change) => {
    const before = document.snapshot();
    let result;

    try {
      result = await change();
    } catch (error) {
      document.restore(before);
      throw error;
    }

    const after = document.snapshot();

    steps.push({ undo: () => document.restore(before), redo: () => document.restore(after) });
    return result;
  };
  const read = (path: string): AptMovie => {
    const stem = path.replace(/\.apt$/, '');

    return parseAptMovie(files.get(`file:${path}`)!, parseConst(files.get(`file:${stem}.const`)!).movieOffset);
  };
  const text = (path: string) => Buffer.from(files.get(`file:${path}`) ?? []).toString('latin1');

  return { files, messages, picks, put, open, record, steps, read, text, modules, api };
};

const at = (timeline: number, depth: number): PlaceAt => ({ timeline, frame: 0, depth, matrix: [2, 0, 0, 3], translate: [40, 50] });

const placed = (movie: AptMovie) =>
  movie.frames[0].items.flatMap((item) => (item.type === 'placeObject' ? [item] : []));

suite('APT add image', () => {
  test('new pixels become a texture, an image, a shape of their size and a placement, saved as one step', async () => {
    const { put, open, record, steps, read, text, files, modules } = createFixture();

    put('/mod', 'Menu');

    const document = await open('/mod/Menu.apt');
    const pixels = Uint8Array.from({ length: 3 * 2 * 4 }, (_, index) => index);

    const shape = await modules.add.addPicture(record, document, { width: 3, height: 2, pixels: Buffer.from(pixels) }, at(0, 5));

    assert.strictEqual(steps.length, 1);
    await document.save();

    const movie = read('/mod/Menu.apt');
    const image = movie.characters[shape - 1];
    const character = movie.characters[shape];

    assert.ok(image.type === 'image' && character.type === 'shape');
    assert.deepStrictEqual(character.bounds, [0, 0, 3, 2]);
    assert.deepStrictEqual(parseDat(text('/mod/Menu.dat')).get(image.texture), { kind: 'standalone', rect: [0, 0, 3, 2] });

    const [run] = parseRu(text(`/mod/Menu_geometry/${character.geometry}.ru`));

    assert.ok(run.style.kind === 'texture' && run.style.character === image.id);
    assert.deepStrictEqual(run.style.transform, [1, 0, 0, 1, 0, 0]);
    assert.deepStrictEqual(run.triangles, [0, 0, 3, 0, 0, 2, 3, 0, 3, 2, 0, 2]);

    const texture = decodeTga(files.get(`file:/mod/art/textures/apt_menu_${image.texture}.tga`)!).levels[0];

    assert.deepStrictEqual([texture.width, texture.height], [4, 2]);
    assert.deepStrictEqual([...texture.pixels.subarray(16, 28)], [...pixels.subarray(12, 24)]);

    const [item] = placed(movie);

    assert.deepStrictEqual([item.depth, item.character, item.matrix, item.translate], [5, shape, [2, 0, 0, 3], [40, 50]]);

    steps[0].undo();
    await document.save();
    assert.strictEqual(files.has(`file:/mod/art/textures/apt_menu_${image.texture}.tga`), false);
    assert.strictEqual(parseDat(text('/mod/Menu.dat')).size, 0);
    assert.strictEqual(read('/mod/Menu.apt').frames[0].items.length, 0);
  });

  test('a region of a sheet the movie has adds only a shape sampling it', async () => {
    const { put, open, record, read, text, files, modules } = createFixture();

    put('/mod', 'Menu');

    const document = await open('/mod/Menu.apt');
    const sheet = await document.addTexture(8, 8, new Uint8Array(8 * 8 * 4));

    await document.save();

    const dat = text('/mod/Menu.dat');
    const textures = [...files.keys()].filter((key) => key.endsWith('.tga'));
    const shape = await modules.add.addPicture(record, document, { image: sheet, box: [2, 1, 7, 4] }, at(0, 1));

    await document.save();

    const movie = read('/mod/Menu.apt');
    const character = movie.characters[shape];

    assert.ok(character.type === 'shape');
    assert.strictEqual(movie.characters.filter((each) => each.type === 'image').length, 1);
    assert.strictEqual(text('/mod/Menu.dat'), dat);
    assert.deepStrictEqual([...files.keys()].filter((key) => key.endsWith('.tga')), textures);

    const [run] = parseRu(text(`/mod/Menu_geometry/${character.geometry}.ru`));

    assert.ok(run.style.kind === 'texture' && run.style.character === sheet);
    assert.deepStrictEqual(run.style.transform, [1, 0, 0, 1, 2, 1]);
    assert.deepStrictEqual(character.bounds, [0, 0, 5, 3]);
  });

  test('a placement that is not numbers, or a picture that is no image, leaves the movie as it was', async () => {
    const { put, open, record, modules } = createFixture();

    put('/mod', 'Menu');

    const document = await open('/mod/Menu.apt');
    const before = document.image.bytes.length;

    assert.throws(() => modules.add.addPicture(record, document, { image: 0, box: [0, 0, 1, 1] }, { ...at(0, 1), depth: -1 }));
    await assert.rejects(modules.add.addPicture(record, document, { image: 0, box: [0, 0, 1, 1] }, at(0, 1)));
    assert.strictEqual(document.image.bytes.length, before);
  });
});

const createImportFixture = ({ isReadOnly = false } = {}) => {
  const fixture = createFixture();
  const { put, open, record, modules } = fixture;
  const otherFolder = isReadOnly ? '/game' : '/mod';
  let forgotten = 0;

  put('/mod', 'Menu');
  put(otherFolder, 'Parts', ['Ready']);

  const source = { id: 'mod', kind: 'mod', base: false, label: 'mod', baseUri: Uri.file('/mod') };
  const archiveModel = {
    getSources: () => [source],
    getArchivesOf: () => [],
    getArchiveByPath: () => undefined,
    isReadOnlyUri: (uri: Uri) => uri.path.startsWith('/game/'),
    resolveUri: () => undefined,
    loadOrder: { getStack: () => [source], findSource: () => source, findPosition: () => undefined },
  };
  const exporter = modules.exports.createAptExports({
    archiveModel: archiveModel as never,
    library: {
      locate: async () => ({ uri: Uri.file(`${otherFolder}/Parts.apt`), origin: 'test' }),
      forget: () => forgotten++,
    } as never,
    targets: { get: () => undefined, set: async () => undefined, clear: async () => undefined, noteCreated: () => undefined, takeCreated: () => undefined },
    findDocument: () => undefined,
    load: (uri) => open(uri.path),
    record,
    isDirty: () => false,
  });

  return { ...fixture, exporter, otherFolder, forgotten: () => forgotten, document: () => open('/mod/Menu.apt') };
};

const addUnexportedSprite = async (fixture: ReturnType<typeof createImportFixture>) => {
  const other = await fixture.open(`${fixture.otherFolder}/Parts.apt`);

  await fixture.modules.edits.editDocument(fixture.record, other, { kind: 'addCharacter', type: 'sprite' });
  await other.save();
  fixture.steps.length = 0;
  return 2;
};

suite('APT add from another movie', () => {
  test('a character with no export is imported and placed at once, exported there only on save', async () => {
    const fixture = createImportFixture();
    const { exporter, read, steps, messages } = fixture;
    const sprite = await addUnexportedSprite(fixture);
    const document = await fixture.document();

    await exporter.addFromMovie(document, { movie: 'Parts', character: sprite, name: 'Sprite2', at: at(0, 3) });

    assert.strictEqual(steps.length, 1);
    assert.strictEqual(read('/mod/Parts.apt').exports.length, 1, 'nothing is written before a save');
    assert.strictEqual(document.pendingExports.length, 1);
    assert.match(messages[0], /Sprite2 to Parts\.apt/);

    await exporter.writePending(document);
    await document.save();

    assert.deepStrictEqual(read('/mod/Parts.apt').exports.map((each) => [each.name, each.character]), [['Ready', 1], ['Sprite2', sprite]]);

    const movie = read('/mod/Menu.apt');
    const [entry] = movie.imports;

    assert.deepStrictEqual([entry.movie, entry.name], ['Parts', 'Sprite2']);
    assert.strictEqual(placed(movie)[0].character, entry.character);
    assert.strictEqual(document.pendingExports.length, 0);
    assert.strictEqual(fixture.forgotten(), 1);
  });

  test('undo before a save takes back the import and leaves the other movie alone', async () => {
    const fixture = createImportFixture();
    const sprite = await addUnexportedSprite(fixture);
    const document = await fixture.document();

    await fixture.exporter.addFromMovie(document, { movie: 'Parts', character: sprite, name: 'Sprite2', at: at(0, 3) });
    fixture.steps[0].undo();
    await fixture.exporter.writePending(document);
    await document.save();

    assert.strictEqual(fixture.read('/mod/Parts.apt').exports.length, 1);
    assert.strictEqual(fixture.read('/mod/Menu.apt').imports.length, 0);
    fixture.steps[0].redo();
    assert.strictEqual(document.pendingExports.length, 1);
  });

  test('an existing export is used as it is, and importing it twice keeps one import', async () => {
    const fixture = createImportFixture();
    const document = await fixture.document();

    await fixture.exporter.addFromMovie(document, { movie: 'Parts', character: 1, name: 'ignored', at: at(0, 1) });
    await fixture.exporter.addFromMovie(document, { movie: 'Parts', character: 1, name: 'ignored', at: at(0, 2) });
    await document.save();

    const movie = fixture.read('/mod/Menu.apt');

    assert.deepStrictEqual(movie.imports.map((each) => each.name), ['Ready']);
    assert.strictEqual(placed(movie).length, 2);
    assert.strictEqual(document.pendingExports.length, 0);
  });

  test('a name already exported for something else is refused', async () => {
    const fixture = createImportFixture();
    const sprite = await addUnexportedSprite(fixture);
    const document = await fixture.document();

    await assert.rejects(fixture.exporter.addFromMovie(document, { movie: 'Parts', character: sprite, name: 'ready' }), /ready/);
  });

  test('a game movie is copied into the mod on save and the export added to the copy', async () => {
    const fixture = createImportFixture({ isReadOnly: true });
    const { exporter, read, picks, files } = fixture;
    const sprite = await addUnexportedSprite(fixture);
    const original = files.get('file:/game/Parts.apt');
    const document = await fixture.document();

    await exporter.addFromMovie(document, { movie: 'Parts', character: sprite, name: 'Sprite2' });

    assert.deepStrictEqual(picks.map((each) => each.fsPath), ['/mod']);
    assert.strictEqual(files.has('file:/mod/Parts.apt'), false);

    await exporter.writePending(document);

    assert.strictEqual(files.get('file:/game/Parts.apt'), original);
    assert.ok(files.has('file:/mod/Parts.const') && files.has('file:/mod/Parts.dat'));
    assert.deepStrictEqual(read('/mod/Parts.apt').exports.map((each) => each.name), ['Ready', 'Sprite2']);
  });
});
