/// <reference lib="dom" />
import * as assert from 'assert';
import type { FrameItem } from '../../formats/apt/aptMovie';
import { layoutText, paintLeaf } from '../../webview/apt/paint';
import { Player } from '../../webview/apt/player';
import type { PageMovie } from '../../webview/apt/protocol';
import { resolve } from '../../webview/apt/resolve';
import { findPointerTargetAt } from '../../webview/apt/hitTest';
import { collect, getImageTexture, getLocalBounds } from '../../webview/apt/scene';
import type { HitArea, Leaf } from '../../webview/apt/scene';
import { state } from '../../webview/apt/state';
import { colorFromApt, concatColor } from '../../webview/apt/timeline';

const place = (
  depth: number,
  character: number,
  extra: Partial<FrameItem> = {},
): FrameItem =>
  ({
    offset: 0,
    type: 'placeObject',
    flags: 0,
    depth,
    character,
    ...extra,
  }) as FrameItem;

const synthetic = (parts: Partial<PageMovie>): PageMovie =>
  ({
    name: 'Synth',
    record: { screenWidth: 100, screenHeight: 100 },
    characters: [],
    imports: [],
    exports: [],
    frames: [],
    spriteFrames: {},
    shapes: {},
    imageTextures: {},
    imageLocations: {},
    behaviours: {},
    ...parts,
  }) as unknown as PageMovie;

const playerOf = (movie: PageMovie) =>
  new Player(movie, 0, {
    resolve,
    scripts: false,
    rootScripts: false,
  });

const sprite = (id: number) => ({ id, offset: 0, type: 'sprite' });
const shape = (id: number) => ({
  id,
  offset: 0,
  type: 'shape',
  bounds: [0, 0, 10, 10],
});

suite('APT scene', () => {
  teardown(() => {
    state.library.clear();
    state.textures.clear();
    state.movie = undefined;
  });

  test("a texture fill naming an import placeholder takes the exporting movie's texture", () => {
    const exporter = synthetic({
      name: 'Art',
      characters: [{ id: 0 }, { id: 1, offset: 0, type: 'image', texture: 1 }],
      exports: [{ name: 'Panel', character: 1 }],
      imageTextures: { 1: 'art/panel.tga' },
    } as unknown as Partial<PageMovie>);
    const shown = synthetic({
      characters: [
        { id: 0 },
        { id: 1, offset: 0, type: 'placeholder' },
      ] as never,
      imports: [{ character: 1, movie: 'Art.apt', name: 'panel' }],
      imageTextures: {},
    } as unknown as Partial<PageMovie>);
    const pixels = { width: 8, height: 8 } as HTMLCanvasElement;

    state.library.set('art', exporter);
    state.textures.set('art/panel.tga', pixels);

    assert.strictEqual(shown.imageTextures[1], undefined);
    assert.strictEqual(getImageTexture(shown, 1), pixels);
    assert.strictEqual(getImageTexture(shown, 9), undefined, 'an unknown id');
  });

  test('a placement colour word is 0xAARRGGBB in both terms, so red stays red', () => {
    const movie = synthetic({
      characters: [{ id: 0, offset: 0, type: 'movie' }, shape(1)],
      frames: [{ items: [place(1, 1, { colorTransform: 0xffff0000, colorAdd: 0x00ff0000 })] }],
    } as unknown as Partial<PageMovie>);
    const [leaf] = collect(playerOf(movie)).leaves;

    assert.deepStrictEqual(leaf.color.mult, [1, 0, 0, 1]);
    assert.deepStrictEqual(leaf.color.add, [1, 0, 0, 0]);
  });

  test('the add term draws nothing on text, fills or textures, as in game', () => {
    const color = colorFromApt(0xff00ffff, 0x00ff0000);
    const styles: string[] = [];
    const ctx = {
      set fillStyle(style: string) {
        styles.push(style);
      },
      setLineDash() {},
      strokeRect() {},
      measureText: () => ({ width: 0 }),
      fillText() {},
      fill() {},
      drawImage() {},
    } as unknown as CanvasRenderingContext2D;
    const pixels = new Uint8ClampedArray([200, 100, 50, 255]);
    const copy = {
      drawImage() {},
      getImageData: () => ({ data: pixels }),
      putImageData() {},
    };
    const movie = synthetic({
      characters: [{ id: 0, offset: 0, type: 'image' }] as PageMovie['characters'],
      imageTextures: { 0: 'a.tga' },
      shapes: { 1: [{ style: { kind: 'solid', color: [200, 100, 50, 255] }, triangles: [], lines: [] }] },
    });
    const leafOf = (id: number, character: object) =>
      ({ movie, id, character, color }) as unknown as Leaf;
    const was = { document: globalThis.document, Path2D: globalThis.Path2D };
    const texture = { width: 1, height: 1 } as HTMLCanvasElement;

    Object.assign(globalThis, {
      document: { createElement: () => ({ getContext: () => copy }) },
      Path2D: class {},
    });
    state.textures.set('a.tga', texture);
    try {
      paintLeaf(ctx, leafOf(1, shape(1)));
      paintLeaf(ctx, leafOf(2, { type: 'editText', bounds: [0, 0, 10, 10], color: 0xffc86432, fontHeight: 10, font: 0, text: 'A' }));
      paintLeaf(ctx, leafOf(0, { id: 0, type: 'image' }));
    } finally {
      state.textures.delete('a.tga');
      Object.assign(globalThis, was);
    }

    assert.deepStrictEqual(styles, ['rgba(0,100,50,1)', 'rgba(0,100,50,1)']);
    assert.deepStrictEqual([...pixels], [0, 100, 50, 255]);
  });

  test('colour transforms nest as mint concatenates them, not as alpha alone', () => {
    const tint = { colorTransform: 0x80ffffff, colorAdd: 0x0000ff00 };
    const movie = synthetic({
      characters: [{ id: 0, offset: 0, type: 'movie' }, sprite(1), shape(2)],
      frames: [{ items: [place(1, 1, tint)] }],
      spriteFrames: { 1: [{ items: [place(1, 2, tint)] }] },
    } as unknown as Partial<PageMovie>);
    const { leaves } = collect(playerOf(movie));
    const expected = concatColor(
      colorFromApt(0x80ffffff, 0x0000ff00),
      colorFromApt(0x80ffffff, 0x0000ff00),
    );
    const half = 128 / 255;

    assert.strictEqual(leaves.length, 1);
    assert.deepStrictEqual(leaves[0].color, expected);
    assert.deepStrictEqual(leaves[0].color.mult, [1, 1, 1, half * half]);
    assert.deepStrictEqual(leaves[0].color.add, [0, 2, 0, 0]);
    assert.strictEqual(leaves[0].alpha, half * half);
  });

  test('an engine surface is one leaf where it stands in paint order, under its masks', () => {
    const movie = synthetic({
      characters: [
        { id: 0, offset: 0, type: 'movie' },
        sprite(1),
        shape(2),
        shape(3),
        shape(4),
      ],
      frames: [
        {
          items: [
            place(1, 4, { clipDepth: 3 }),
            place(2, 1),
            place(3, 3),
            place(4, 3),
          ],
        },
      ],
      spriteFrames: { 1: [{ items: [place(1, 2)] }] },
    } as unknown as Partial<PageMovie>);
    const player = playerOf(movie);
    const surface = [...player.root.children.values()].find(
      (child) => child.character?.type === 'sprite',
    );
    const { leaves } = collect(player, (instance) => instance === surface);

    assert.deepStrictEqual(
      leaves.map((leaf) => leaf.id),
      [1, 3, 3],
    );
    assert.ok(leaves[0].surfaceBox, 'its stored art is gone');
    assert.strictEqual(leaves[0].masks?.length, 1);
    assert.deepStrictEqual(getLocalBounds(leaves[0]), [0, 0, 10, 10]);
    assert.deepStrictEqual(
      collect(player).leaves.map((leaf) => leaf.id),
      [2, 3, 3],
    );
  });

  test('an empty clip placed with a clip depth masks nothing', () => {
    const movie = synthetic({
      characters: [
        { id: 0, offset: 0, type: 'movie' },
        sprite(1),
        sprite(2),
        shape(3),
      ],
      frames: [
        {
          items: [
            place(1, 1, { clipDepth: 5 }),
            place(2, 2, { clipDepth: 5 }),
            place(3, 3),
          ],
        },
      ],
      spriteFrames: { 1: [{ items: [] }], 2: [{ items: [place(1, 3)] }] },
    } as unknown as Partial<PageMovie>);
    const { leaves } = collect(playerOf(movie));
    const covered = leaves.find((leaf) => leaf.top === 3)!;

    assert.strictEqual(
      covered.masks?.length,
      1,
      'only the clip with something in it is a mask',
    );
  });
});

suite('APT text layout', () => {
  const measure = (line: string) => line.length * 5;
  const field = (extra: Record<string, unknown>) =>
    ({
      type: 'editText',
      bounds: [0, 0, 100, 20],
      font: 0,
      alignment: 0,
      color: 0xffffffff,
      fontHeight: 10,
      readonly: 0,
      multiline: 0,
      wordwrap: 0,
      ...extra,
    }) as never;

  test('a single line sits centred in its box by its own width', () => {
    const { lines, baseline } = layoutText(
      field({ alignment: 2 }),
      'abcd',
      measure,
    );

    assert.strictEqual(baseline, 'middle');
    assert.deepStrictEqual(lines, [{ text: 'abcd', x: 40, y: 10 }]);
  });

  test('a multiline wordwrap field wraps at the gutter, breaks on \\r, and hangs from the top', () => {
    const { lines, baseline } = layoutText(
      field({
        bounds: [0, 0, 50, 100],
        multiline: 1,
        wordwrap: 1,
      }),
      'aaa bbb ccc\rddd',
      measure,
    );

    assert.strictEqual(baseline, 'top');
    assert.deepStrictEqual(
      lines.map((line) => line.text),
      ['aaa bbb', 'ccc', 'ddd'],
    );
    assert.deepStrictEqual(
      lines.map((line) => [line.x, line.y]),
      [
        [2, 2],
        [2, 13.5],
        [2, 25],
      ],
    );
  });
});

suite('APT button picking', () => {
  const buttonMovie = (hit: number, extra: Partial<PageMovie> = {}) =>
    synthetic({
      characters: [
        { id: 0, offset: 0, type: 'movie' },
        {
          id: 1,
          offset: 0,
          type: 'button',
          bounds: [0, 0, 100, 100],
          records: [
            { flags: 7, character: 2, depth: 1, matrix: [1, 0, 0, 1], translate: [0, 0] },
            { flags: 8, character: hit, depth: 1, matrix: [2, 0, 0, 2], translate: [10, 0] },
          ],
          actions: [],
        },
        { id: 2, offset: 0, type: 'shape', bounds: [0, 0, 100, 100] },
        { id: 3, offset: 0, type: 'editText', bounds: [0, 0, 20, 10] },
        { id: 4, offset: 0, type: 'sprite' },
        { id: 5, offset: 0, type: 'image' },
      ],
      frames: [{ items: [place(1, 1)] }],
      spriteFrames: { 4: [{ items: [place(1, 2)] }] },
      hitMeshes: {
        1: {
          vertices: [0, 0, 5, 0, 5, 20, 0, 20, 15, 0, 20, 0, 20, 20, 15, 20, 5, 5, 15, 5, 15, 15, 5, 15],
          triangles: [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 1, 4, 9, 1, 9, 8, 11, 10, 7, 11, 7, 2],
        },
      },
      ...extra,
    } as unknown as Partial<PageMovie>);
  const isHit = (movie: PageMovie, point: [number, number]) => findPointerTargetAt(collect(playerOf(movie)).hits, point)?.id === 1;

  test("a button is hit inside its own mesh through the record's placement, whatever the shape's bounds", () => {
    const movie = buttonMovie(2);

    assert.ok(isHit(movie, [12, 20]));
    assert.ok(isHit(movie, [30, 5]));
    assert.ok(!isHit(movie, [30, 20]), 'the hole');
    assert.ok(!isHit(movie, [60, 20]), "inside the shape's bounds only");
    assert.ok(!isHit(movie, [5, 20]));
  });

  test('a button without a mesh takes no pointer', () => {
    assert.ok(!isHit(buttonMovie(2, { hitMeshes: {} }), [12, 20]));
  });

  test('a hit record naming a text field is its box, one naming a sprite or an image nothing', () => {
    assert.ok(isHit(buttonMovie(3), [30, 15]));
    assert.ok(!isHit(buttonMovie(3), [30, 25]));
    assert.ok(!isHit(buttonMovie(4), [12, 20]));
    assert.ok(!isHit(buttonMovie(5), [12, 20]));
  });

  const hitArea = (button: string, matrix: HitArea['leaf']['matrix']): HitArea =>
    ({
      target: {
        name: button,
        id: 1,
        character: { type: 'button' },
        movie: { hitMeshes: { 1: { vertices: [-10, -5, 10, -5, 10, 5, -10, 5], triangles: [0, 1, 2, 0, 2, 3] } } },
      },
      leaf: { matrix, character: { type: 'shape', bounds: [-10, -5, 10, 5], geometry: 0 } },
    }) as unknown as HitArea;
  const nameAt = (hits: HitArea[], point: [number, number]) => findPointerTargetAt(hits, point)?.name;

  test('an empty mask over a button leaves it clickable, as it leaves it drawn', () => {
    const [hit] = [hitArea('button', [1, 0, 0, 1, 100, 50])];

    hit.leaf.masks = [[]];
    assert.strictEqual(nameAt([hit], [105, 52]), 'button');
  });

  test('the placement scales the area', () => {
    const hits = [hitArea('button', [2, 0, 0, 2, 0, 0])];

    assert.strictEqual(nameAt(hits, [19, 0]), 'button');
    assert.strictEqual(nameAt(hits, [21, 0]), undefined);
  });

  test('the topmost button wins where two overlap', () => {
    const hits = [
      hitArea('below', [1, 0, 0, 1, 0, 0]),
      hitArea('above', [1, 0, 0, 1, 5, 0]),
    ];

    assert.strictEqual(nameAt(hits, [8, 0]), 'above');
    assert.strictEqual(nameAt(hits, [-8, 0]), 'below');
  });

  test('a collapsed placement takes nothing', () => {
    assert.strictEqual(
      nameAt([hitArea('button', [0, 0, 0, 0, 0, 0])], [0, 0]),
      undefined,
    );
  });
});
