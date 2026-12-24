/// <reference lib="dom" />
import * as assert from 'assert';
import type * as vscode from 'vscode';
import { collectClip } from '../../formats/apt/aptClip';
import { createAptMovie } from '../../formats/apt/aptCreate';
import { parseRu, writeDat, writeRu } from '../../formats/apt/aptGeometry';
import { parseAptMovie, parseConst, parseSpriteFrames } from '../../formats/apt/aptMovie';
import type { Frame, FrameItem } from '../../formats/apt/aptMovie';
import { addBlock, appendConstItems, decompileBlock } from '../../formats/apt/aptScript';
import { decodeTimeline } from '../../formats/apt/aptTimeline';
import { applyAptEdit } from '../../formats/apt/writer/applyAptEdit';
import type { AptEdit } from '../../formats/apt/writer/aptEdit';
import { AptImage } from '../../formats/apt/writer/aptImage';
import { pasteBlock, pasteClip } from '../../formats/apt/writer/pasteClip';
import { createAptClipboard } from '../../features/apt/aptClipboard';
import type { AptDocument } from '../../features/apt/aptDocument';
import type { RecordChange } from '../../features/apt/aptDocumentEdits';
import { computeAlignment, listReorderSwaps } from '../../webview/apt/itemCommandMath';
import { getEditableSelection, isHidden, isPickable, setSelection, getSelectedPaths, toggleSelection } from '../../webview/apt/selection';
import { state } from '../../webview/apt/state';
import { decodeWindows1252 } from '../../core/windows1252';


type Place = Extract<FrameItem, { type: 'placeObject' }>;

const bytesOf = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));

const createMovie = (name: string) => {
  const made = createAptMovie({ width: 800, height: 600, exports: [] });
  const image = new AptImage(made.apt);
  let constBytes: Uint8Array = made.constFile;
  const files = new Map<string, Uint8Array>();
  const movieOffset = parseConst(constBytes).movieOffset;
  const edit = (change: AptEdit) => applyAptEdit(image, movieOffset, change);
  const movie = () => parseAptMovie(image.bytes, movieOffset);
  const consts = () => parseConst(constBytes).items;
  const addScript = (text: string) => {
    const { start, added } = addBlock(image, text, consts());

    constBytes = appendConstItems(constBytes, added);
    return start;
  };
  const frames = (id: number): Frame[] => {
    const character = movie().characters[id];

    if (!id) {
      return movie().frames;
    }
    assert.ok(character.type === 'sprite');
    return parseSpriteFrames(image.bytes, character);
  };
  const stage = (id: number) => decodeTimeline(image.bytes, frames(id));
  const places = (id: number, frame = 0) => frames(id)[frame].items.filter((item): item is Place => item.type === 'placeObject');
  const source = () => ({ name, apt: image.bytes, constBytes });
  const read = async (path: string) => files.get(path);
  const addConsts = (added: ReturnType<typeof consts>) => (constBytes = appendConstItems(constBytes, added));

  return { name, image, movieOffset, edit, movie, consts, addScript, frames, stage, places, source, read, files, addConsts, constBytes: () => constBytes };
};

const createTween = () => {
  const made = createMovie('Tween');
  const { edit } = made;
  const shape = edit({ kind: 'addCharacter', type: 'shape' }).character!;

  edit({ kind: 'addFrame', timeline: 0 });
  edit({ kind: 'addFrame', timeline: 0 });
  edit({ kind: 'placeObject', timeline: 0, frame: 0, depth: 1, character: shape, translate: [10, 20] });
  edit({ kind: 'placeObject', timeline: 0, frame: 0, depth: 2, character: shape, translate: [100, 20], name: 'moving' });
  edit({ kind: 'timeline', timeline: 0, operation: { op: 'tween', depth: 2, from: 0, to: 2, end: { x: 200, y: 20 } } });
  return { ...made, shape };
};

suite('APT stage editing', () => {
  test('removing an instance takes it off every frame and leaves the others', () => {
    const { edit, stage } = createTween();

    edit({ kind: 'removeInstances', timeline: 0, frame: 1, depths: [2] });

    assert.deepStrictEqual(stage(0).map((each) => [...each.display.keys()]), [[1], [1], [1]]);
    assert.throws(() => edit({ kind: 'removeInstances', timeline: 0, frame: 0, depths: [9] }), /depth 9/);
  });

  test('a duplicate keeps the animation, offset, above every depth', () => {
    const { edit, stage } = createTween();
    const before = stage(0).map((each) => each.display.get(2)!.translate);
    const { depths } = edit({ kind: 'duplicateInstances', timeline: 0, frame: 0, depths: [2], offset: [10, 10] });

    assert.deepStrictEqual(depths, [3]);
    assert.deepStrictEqual(
      stage(0).map((each) => each.display.get(3)!.translate),
      before.map(([x, y]) => [x + 10, y + 10]),
    );
    assert.deepStrictEqual(stage(0).map((each) => each.display.get(2)!.translate), before);
    assert.strictEqual(stage(0)[2].display.get(3)!.name, 'moving');
  });

  test('grouping moves still items into a sprite that sits where they were', () => {
    const { edit, stage, movie, shape } = createTween();

    edit({ kind: 'placeObject', timeline: 0, frame: 0, depth: 4, character: shape, translate: [50, 60] });
    assert.throws(() => edit({ kind: 'groupInstances', timeline: 0, frame: 0, depths: [1, 2], translate: [0, 0] }), /grouped/);

    const { character, depths } = edit({ kind: 'groupInstances', timeline: 0, frame: 0, depths: [1, 4], translate: [10, 20] });

    assert.deepStrictEqual(depths, [4]);
    assert.strictEqual(movie().characters[character!].type, 'sprite');
    assert.deepStrictEqual([...stage(0)[2].display.keys()].sort(), [2, 4]);
    assert.deepStrictEqual(stage(0)[2].display.get(4)!.translate, [10, 20]);
    assert.deepStrictEqual(
      [...stage(character!)[0].display].map(([depth, slot]) => [depth, slot.translate]),
      [[1, [0, 0]], [4, [40, 40]]],
    );
  });

  test('a batch applies every edit', () => {
    const { edit, places } = createTween();
    const [first, second] = places(0);

    edit({
      kind: 'batch',
      edits: [
        { kind: 'placement', offset: first.offset, change: { translate: [1, 2] } },
        { kind: 'placement', offset: second.offset, change: { translate: [3, 4] } },
      ],
    });

    assert.deepStrictEqual(places(0).map((each) => each.translate), [[1, 2], [3, 4]]);
  });

  test('alignment lines boxes up and reordering swaps give the asked order', () => {
    const boxes: [number, number, number, number][] = [[0, 0, 10, 10], [30, 5, 50, 15], [100, 40, 110, 50]];

    assert.deepStrictEqual(computeAlignment(boxes, 'left').map(([x]) => x), [0, -30, -100]);
    assert.deepStrictEqual(computeAlignment(boxes, 'bottom').map(([, y]) => y), [40, 35, 0]);
    assert.deepStrictEqual(computeAlignment(boxes, 'across').map(([x]) => x), [0, 15, 0]);

    for (const [from, to, wanted] of [[1, 7, [3, 7, 1]], [7, 1, [7, 1, 3]]] as const) {
      const occupant = new Map([1, 3, 7].map((depth) => [depth, depth]));

      for (const [a, b] of listReorderSwaps([1, 3, 7], from, to)) {
        const first = occupant.get(a)!;

        occupant.set(a, occupant.get(b)!);
        occupant.set(b, first);
      }
      assert.deepStrictEqual([1, 3, 7].map((depth) => occupant.get(depth)), wanted);
    }
  });

  test('picking several, and hidden and locked items, are kept in the page alone', () => {
    setSelection(['/1', '/2']);
    toggleSelection('/3');
    assert.deepStrictEqual(getSelectedPaths(), ['/1', '/2', '/3']);
    toggleSelection('/1');
    assert.deepStrictEqual(getSelectedPaths(), ['/2', '/3']);
    state.inspected = '/5';
    assert.deepStrictEqual(getSelectedPaths(), ['/5']);

    state.hidden.add('/2');
    state.locked.add('/3');
    assert.ok(isHidden('/2/1') && !isHidden('/21'));
    assert.ok(!isPickable('/3') && isPickable('/4'));
    state.hidden.clear();
    state.locked.clear();
    state.inspected = undefined;
  });
});

suite('APT editing inside a component', () => {
  test('the component entered is not itself moved, copied or deleted', () => {
    const scope = { path: '/4', matrixItem: 1, parent: { movie: undefined, character: { type: 'movie' } } };
    const player = { find: () => scope } as unknown as Parameters<typeof getEditableSelection>[0];

    state.movie = undefined;
    state.inspected = '/4';
    assert.strictEqual(getEditableSelection(player).length, 1);
    state.entered = '/4';
    assert.deepStrictEqual(getEditableSelection(player), []);
    state.entered = undefined;
    state.inspected = undefined;
  });
});

const createComponent = () => {
  const made = createMovie('Source');
  const { edit, files, addScript, movie } = made;
  const image = edit({ kind: 'addCharacter', type: 'image' }).character!;
  const shape = edit({ kind: 'addCharacter', type: 'shape' }).character!;
  const field = edit({ kind: 'addCharacter', type: 'editText' }).character!;
  const imported = edit({ kind: 'addImport', movie: 'Shared', name: 'Button' }).character!;
  const sprite = edit({ kind: 'addCharacter', type: 'sprite' }).character!;

  files.set(
    `Source_geometry/${shape}.ru`,
    bytesOf(writeRu([{ style: { kind: 'texture', color: [255, 255, 255, 255], character: image, transform: [1, 0, 0, 1, 0, 0] }, triangles: [0, 0, 8, 0, 0, 8], lines: [] }])),
  );
  files.set('Source.dat', bytesOf(writeDat(new Map([[image, { kind: 'standalone', rect: [0, 0, 8, 8] }]]))));
  files.set(`art/textures/apt_source_${image}.tga`, new Uint8Array(32).fill(7));
  edit({ kind: 'placeObject', timeline: sprite, frame: 0, depth: 1, character: shape });
  edit({ kind: 'placeObject', timeline: sprite, frame: 0, depth: 2, character: field, name: 'label' });
  edit({ kind: 'placeObject', timeline: sprite, frame: 0, depth: 3, character: imported });
  edit({ kind: 'addFrameScript', timeline: sprite, frame: 0, block: addScript('this.caption = "hello"; function f(a) { return a + "world"; }') });
  edit({ kind: 'placeObject', timeline: 0, frame: 0, depth: 5, character: sprite, translate: [40, 30], name: 'panel' });
  edit({ kind: 'addClipAction', offset: made.places(0)[0].offset, events: 4, block: addScript('trace("tick");') });
  edit({ kind: 'addExport', name: 'Panel', character: sprite });
  return { ...made, ids: { image, shape, field, imported, sprite }, count: () => movie().characters.length };
};

const paste = async (target: ReturnType<typeof createMovie>, clip: Awaited<ReturnType<typeof collectClip>>, timeline = 0, isSource = false) => {
  const pasted = await pasteClip(
    { image: target.image, movieOffset: target.movieOffset, name: target.name, consts: target.consts(), read: target.read, isSource },
    clip,
    timeline,
    0,
  );

  pasted.files.forEach((bytes, path) => target.files.set(path, bytes));
  target.addConsts(pasted.addedConsts);
  return pasted;
};

suite('APT clipboard', () => {
  test('a component pasted into another movie brings its characters, files, constants and scripts, ids remapped', async () => {
    const source = createComponent();
    const clip = await collectClip(source.source(), 0, 0, [5], source.read);
    const target = createMovie('Target');

    for (let index = 0; index < 6; index++) {
      target.edit({ kind: 'addCharacter', type: 'sprite' });
    }
    target.addConsts([{ kind: 'string', value: 'other', offset: 0 }]);

    const { depths, notes } = await paste(target, clip);
    const movie = target.movie();
    const [panel] = target.places(0);
    const sprite = movie.characters[panel.character!];

    assert.deepStrictEqual(notes, []);
    assert.deepStrictEqual(depths, [1]);
    assert.ok(sprite.type === 'sprite' && sprite.id > 6);
    assert.strictEqual(panel.name, 'panel');
    assert.deepStrictEqual(panel.translate, [40, 30]);
    assert.deepStrictEqual(movie.exports, [{ name: 'Panel', character: sprite.id }]);
    assert.strictEqual(movie.imports.length, 1);
    assert.strictEqual(movie.imports[0].name, 'Button');

    const [shapePlace, fieldPlace, importPlace] = target.places(sprite.id);
    const shape = movie.characters[shapePlace.character!];
    const field = movie.characters[fieldPlace.character!];

    assert.ok(shape.type === 'shape' && field.type === 'editText');
    assert.strictEqual(field.text, 'Text');
    assert.strictEqual(importPlace.character, movie.imports[0].character);

    const [run] = parseRu(decodeWindows1252(target.files.get(`Target_geometry/${shape.geometry}.ru`)!));

    assert.ok(run.style.kind === 'texture');

    const picture = movie.characters[run.style.character];

    assert.ok(picture.type === 'image' && picture.texture === picture.id && picture.id !== source.ids.image);
    assert.match(decodeWindows1252(target.files.get('Target.dat')!), new RegExp(`${picture.texture}=0 0 8 8`));
    assert.deepStrictEqual(target.files.get(`art/textures/apt_target_${picture.texture}.tga`), new Uint8Array(32).fill(7));

    const script = target.frames(sprite.id)[0].items.find((item) => item.type === 'action');
    const sourceScript = source.frames(source.ids.sprite)[0].items.find((item) => item.type === 'action');

    assert.ok(script?.type === 'action' && sourceScript?.type === 'action');
    assert.strictEqual(
      decompileBlock(target.image.bytes, script.block, target.consts()).text,
      decompileBlock(source.image.bytes, sourceScript.block, source.consts()).text,
    );
    assert.match(decompileBlock(target.image.bytes, panel.clipActions![0].block, target.consts()).text, /tick/);
  });

  test('pasting into the same movie places the same characters beside the original', async () => {
    const source = createComponent();
    const clip = await collectClip(source.source(), 0, 0, [5], source.read);
    const count = source.count();
    const { depths } = await paste(source, clip, 0, true);
    const [original, copy] = source.places(0);

    assert.strictEqual(source.count(), count);
    assert.deepStrictEqual(depths, [6]);
    assert.strictEqual(copy.character, original.character);
    assert.deepStrictEqual(copy.translate, [50, 40]);
    assert.notStrictEqual(copy.clipActions![0].block, original.clipActions![0].block);
    await assert.rejects(paste(source, clip, source.ids.sprite, true), /into itself/);
  });

  test('what the source imports and the paste cannot find gets an empty slot, not the number of the source', async () => {
    for (const from of ['Gone', 'Target']) {
      const source = createMovie('Source');
      const target = createMovie('Target');
      const slot = source.edit({ kind: 'addImport', movie: from, name: 'Missing' }).character!;

      source.edit({ kind: 'placeObject', timeline: 0, frame: 0, depth: 1, character: slot });

      const sprite = target.edit({ kind: 'addCharacter', type: 'sprite' }).character!;

      assert.strictEqual(sprite, slot);
      if (from !== 'Target') {
        source.edit({ kind: 'removeImport', index: 0 });
      }

      await paste(target, await collectClip(source.source(), 0, 0, [1], source.read), sprite);

      const [placed] = target.places(sprite);

      assert.notStrictEqual(placed.character, sprite, from);
      assert.strictEqual(target.movie().characters[placed.character!].type, 'placeholder', from);
    }
  });

  test('an import of the movie pasted into is not placed inside what it imports', async () => {
    const source = createMovie('Source');
    const target = createMovie('Target');
    const sprite = target.edit({ kind: 'addCharacter', type: 'sprite' }).character!;

    target.edit({ kind: 'addExport', name: 'Own', character: sprite });

    const slot = source.edit({ kind: 'addImport', movie: 'Target', name: 'Own' }).character!;

    source.edit({ kind: 'placeObject', timeline: 0, frame: 0, depth: 1, character: slot });

    const clip = await collectClip(source.source(), 0, 0, [1], source.read);

    await assert.rejects(paste(target, clip, sprite), /pasted into itself/);
  });

  test('a copied script runs the same in another movie', () => {
    const source = createComponent();
    const action = source.frames(source.ids.sprite)[0].items.find((item) => item.type === 'action');
    const target = createMovie('Target');

    assert.ok(action?.type === 'action');

    const { start, addedConsts } = pasteBlock({ image: target.image, consts: target.consts() }, source.source(), action.block);

    target.addConsts(addedConsts);
    assert.strictEqual(
      decompileBlock(target.image.bytes, start, target.consts()).text,
      decompileBlock(source.image.bytes, action.block, source.consts()).text,
    );
  });

  test('the editor keeps one clipboard and records a paste as one change', async () => {
    const source = createComponent();
    const target = createMovie('Target');
    const documentOf = (made: ReturnType<typeof createMovie>): AptDocument =>
      ({
        uri: { toString: () => made.name } as vscode.Uri,
        name: made.name,
        image: made.image,
        files: made.files,
        constFile: { movieOffset: made.movieOffset, items: made.consts() },
        snapshot: () => ({ apt: made.image.bytes, constBytes: made.constBytes() }),
        readBeside: made.read,
        addConstItems: made.addConsts,
      }) as unknown as AptDocument;
    const labels: string[] = [];
    const record: RecordChange = (_, label, change) => {
      labels.push(label);
      return change();
    };
    const clipboard = createAptClipboard();
    let changes = 0;

    clipboard.subscribe(() => changes++);
    await assert.rejects(clipboard.pasteItems(record, documentOf(target), 0, 0));
    await clipboard.copyItems(documentOf(source), 0, 0, [5]);
    assert.deepStrictEqual(clipboard.describe(), { items: 1 });
    await clipboard.pasteItems(record, documentOf(target), 0, 0);

    assert.strictEqual(changes, 1);
    assert.deepStrictEqual(labels, ['paste']);
    assert.strictEqual(target.places(0).length, 1);
    assert.ok([...target.files.keys()].some((path) => path.startsWith('art/textures/apt_target_')));
  });
});
