import * as assert from 'assert';
import type * as vscode from 'vscode';
import type { AptDocument } from '../../features/apt/aptDocument';
import { createAptMovie } from '../../formats/apt/aptCreate';
import { setShapeGeometry } from '../../formats/apt/aptAssets';
import { parseConst } from '../../formats/apt/aptMovie';
import { appendConstItems } from '../../formats/apt/aptScript';
import { decodeTimeline } from '../../formats/apt/aptTimeline';
import { findScriptSymbol, findSymbolSteps, listSymbolUses, readSymbolSource } from '../../formats/apt/listSymbolUses';
import { applyAptEdit } from '../../formats/apt/writer/applyAptEdit';
import type { AptEdit } from '../../formats/apt/writer/aptEdit';
import { AptImage } from '../../formats/apt/writer/aptImage';
import { requireWithVscode } from './requireWithVscode';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createAptSymbolCopies } = requireWithVscode({ FileType: { File: 1, Directory: 2 }, EventEmitter: class {} }, () => require('../../features/apt/aptSymbolCopy') as typeof import('../../features/apt/aptSymbolCopy'));

const createMovie = (name: string, exports: string[] = []) => {
  const made = createAptMovie({ width: 800, height: 600, exports });
  const image = new AptImage(made.apt);
  let constBytes: Uint8Array = made.constFile;
  const movieOffset = parseConst(constBytes).movieOffset;
  const files = new Map<string, Uint8Array>();
  const uri = `/${name}.apt` as unknown as vscode.Uri;
  const document = {
    name,
    uri,
    image,
    files,
    get constFile() {
      return parseConst(constBytes);
    },
    snapshot: () => ({ apt: image.bytes.slice(), constBytes }),
    readBeside: async (path: string) => files.get(path),
    addConstItems: (items: Parameters<typeof appendConstItems>[1]) => (constBytes = appendConstItems(constBytes, items)),
  } as unknown as AptDocument;
  const edit = (change: AptEdit) => applyAptEdit(image, movieOffset, change);
  const add = (type: 'sprite' | 'shape') => edit({ kind: 'addCharacter', type }).character!;
  const shape = () => {
    const id = add('shape');

    for (const [path, bytes] of setShapeGeometry(image, movieOffset, name, id, [{ style: { kind: 'solid', color: [200, 0, 0, 255] }, triangles: [0, 0, 9, 0, 0, 9], lines: [] }])) {
      files.set(path, bytes);
    }
    return id;
  };
  const place = (timeline: number, depth: number, character: number, placedAs?: string) =>
    edit({ kind: 'placeObject', timeline, frame: 0, depth, character, translate: [0, 0], name: placedAs });
  const source = () => readSymbolSource(image.bytes, movieOffset);
  const shown = (timeline: number) => [...decodeTimeline(image.bytes, timeline ? source().spriteFrames[timeline] : source().frames)[0].display].map(([depth, slot]) => [depth, slot.character]);

  return { document, files, edit, add, shape, place, source, shown };
};

const createMenu = () => {
  const menu = createMovie('Menu');
  const shape = menu.shape();
  const label = menu.add('sprite');
  const panel = menu.add('sprite');

  menu.place(label, 1, shape);
  menu.place(panel, 1, label, 'Label');
  menu.place(0, 1, panel, 'First');
  menu.place(0, 2, panel, 'Second');
  return { ...menu, ids: { shape, label, panel } };
};

const createCopies = (...movies: ReturnType<typeof createMovie>[]) => {
  const documents = new Map(movies.map((each) => [each.document.uri as unknown as string, each.document]));

  return createAptSymbolCopies({
    library: { locate: async (name: string) => ({ uri: `/${name}.apt` }) } as never,
    findDocument: (key) => documents.get(key),
    load: async () => assert.fail('every movie is open'),
    record: (_document, _label, change) => change(),
  });
};

const firstPlace = { timeline: 0, frame: 0, depths: [1], offset: [10, 10] as [number, number] };

suite('APT symbol copies', () => {
  test('a symbol copy is a duplicate showing a new symbol, whose parts stay shared', async () => {
    const menu = createMenu();
    const { panel, label } = menu.ids;
    const { depths } = await createCopies(menu).copy(menu.document, { mode: 'symbol', items: firstPlace });
    const copy = menu.shown(0).find(([depth]) => depth === depths![0])![1];

    assert.notStrictEqual(copy, panel);
    assert.deepStrictEqual(menu.shown(0).slice(0, 2), [[1, panel], [2, panel]]);
    assert.deepStrictEqual(menu.shown(copy), [[1, label]]);
  });

  test('a copy with parts copies every nested symbol and its geometry', async () => {
    const menu = createMenu();
    const { panel, label, shape } = menu.ids;
    const { depths } = await createCopies(menu).copy(menu.document, { mode: 'parts', items: firstPlace });
    const copy = menu.shown(0).find(([depth]) => depth === depths![0])![1];
    const inner = menu.shown(copy)[0][1];
    const leaf = menu.shown(inner)[0][1];

    assert.ok(![panel, label].includes(inner) && leaf !== shape && inner !== label);
    assert.deepStrictEqual(menu.shown(panel), [[1, label]]);

    const character = menu.source().characters[leaf];

    assert.ok(character.type === 'shape' && character.geometry !== shape);
    assert.ok(menu.files.has(`Menu_geometry/${character.geometry}.ru`));
  });

  test('copying an imported symbol makes one of this movie and leaves the other as it was', async () => {
    const parts = createMovie('Parts');
    const shape = parts.shape();
    const button = parts.add('sprite');

    parts.place(button, 1, shape);
    parts.edit({ kind: 'addExport', name: 'Ready', character: button });

    const main = createMovie('Main');
    const slot = main.edit({ kind: 'addImport', movie: 'Parts', name: 'Ready' }).character!;

    main.place(0, 1, slot);

    const before = parts.document.image.bytes.slice();
    const { character, notes } = await createCopies(parts, main).copy(main.document, { mode: 'symbol', character: slot });
    const made = main.source().characters[character!];

    assert.deepStrictEqual(notes, []);
    assert.strictEqual(made.type, 'sprite');
    assert.strictEqual(main.source().characters[main.shown(character!)[0][1]].type, 'shape');
    assert.strictEqual(main.source().exports.length, 0);
    assert.deepStrictEqual(parts.document.image.bytes, before);
  });

  test('every element using a symbol is listed by name and place, with the way to it', () => {
    const menu = createMenu();
    const { panel, label } = menu.ids;

    assert.deepStrictEqual(
      listSymbolUses(menu.source(), panel).map((use) => [use.name, use.ownerName, use.depth]),
      [['First', '', 1], ['Second', '', 2]],
    );
    assert.deepStrictEqual(listSymbolUses(menu.source(), label).map((use) => [use.name, use.ownerName]), [['Label', 'First']]);
    assert.deepStrictEqual(findSymbolSteps(menu.source(), label), [{ key: '1', frame: 0 }, { key: '1', frame: 0 }]);

    menu.edit({ kind: 'addFrameScript', timeline: label, frame: 0, block: 64 });
    assert.strictEqual(findScriptSymbol(menu.source(), 64), label);
  });
});
