import * as assert from 'assert';
import type { MapCliffRecord, MapTextureClass } from '../../formats/map/mapBlendTiles';
import type { MapEdit } from '../../formats/map/mapEdit';
import { encodeTga } from '../../formats/texture/textureEncode';
import type { TerrainPatch } from '../../formats/map/mapTerrain';
import { DEFAULT_SCATTER_OPTIONS, createScatterRow } from '../../game/mapbrush/mapBrush';
import type { MapBrush } from '../../game/mapbrush/mapBrush';
import { getCellCliff } from '../../game/terrain/cellCliff';
import { createTileLayout, getStampedTile } from '../../game/terrain/tileLayout';
import { DEFAULT_BRUSH } from '../../webview/map/brush/brushCore';
import type { TerrainToolOptions, TerrainToolValues } from '../../webview/map/terrainToolOptions';
import type { ToolViewport } from '../../webview/map/toolViewport';
import { createTerrainEdits } from '../../webview/map/terrainEdits';

const loadPage = () => {
  const global = globalThis as { acquireVsCodeApi?: () => unknown; requestAnimationFrame?: unknown; cancelAnimationFrame?: unknown };

  global.acquireVsCodeApi ??= () => ({ postMessage: () => undefined, getState: () => undefined, setState: () => undefined });
  global.requestAnimationFrame ??= () => 0;
  global.cancelAnimationFrame ??= () => undefined;
  /* eslint-disable @typescript-eslint/no-require-imports */
  return {
    ...(require('../../webview/map/terrainTool') as typeof import('../../webview/map/terrainTool')),
    ...(require('../../webview/map/brush/texturePaint') as typeof import('../../webview/map/brush/texturePaint')),
    ...(require('../../webview/map/brush/classWidths') as typeof import('../../webview/map/brush/classWidths')),
    ...(require('../../webview/map/terrainTypeImages') as typeof import('../../webview/map/terrainTypeImages')),
    ...(require('../../webview/map/texturePicker') as typeof import('../../webview/map/texturePicker')),
    ...(require('../../webview/map/state') as typeof import('../../webview/map/state')),
  };
  /* eslint-enable @typescript-eslint/no-require-imports */
};

const { createClassWidths, createTerrainTool, createTerrainTypeImages, createTexturePaint, listTextureBrushes, state } = loadPage();

let addedClassWait: { reason: string; done: Promise<unknown> } | undefined;

const settle = () => new Promise((resolve) => setImmediate(resolve));

const GRASS: MapTextureClass = { firstTile: 0, tileCount: 4, width: 2, name: 'GrassA' };
const GRAVEL: MapTextureClass = { firstTile: 4, tileCount: 4, width: 2, name: 'Gravel' };
const MOSS: MapTextureClass = { firstTile: 8, tileCount: 4, width: 2, name: 'Moss' };
const SAND: MapTextureClass = { firstTile: 12, tileCount: 4, width: 2, name: 'Sand' };
const MUD: MapTextureClass = { firstTile: 16, tileCount: 4, width: 2, name: 'Mud' };
const CLASSES = [GRASS, GRAVEL, MOSS, SAND, MUD];
const SIZE = 40;
const FACE = 768;

const road = (changes: Partial<MapBrush> = {}): MapBrush => ({
  name: 'Road',
  rows: [createScatterRow('Tree')],
  options: { ...DEFAULT_SCATTER_OPTIONS, size: 200 },
  texture: { textures: [{ name: 'Gravel', weight: 100, band: 0 }, { name: 'Moss', weight: 100, band: 1 }], edge: 'noise', radiusScale: 2 },
  bands: { mode: 'path', edges: [0.4, 1], ragged: 0, density: [100, 100] },
  ...changes,
});

const setPage = (classes = CLASSES, samples = new Uint16Array(SIZE * SIZE).fill(10)) => {
  const cells = SIZE * SIZE;

  state.readOnly = false;
  state.isCliffTextureCleared = false;
  state.heights = { width: SIZE, height: SIZE, border: 0, boundaries: [], samples };
  state.terrain = {
    verticalScale: 1,
    textures: {
      tiles: Uint16Array.from({ length: cells }, (_, at) => getStampedTile(GRASS, at % SIZE, Math.floor(at / SIZE))),
      blends: new Uint32Array(cells),
      extraBlends: new Uint32Array(cells),
      cliffs: new Uint32Array(cells),
      textureClasses: classes,
      blendRecords: [],
      cliffRecords: [],
    },
    passability: { version: 18, planes: 6, flags: new Uint8Array(cells) },
    water: [],
    rivers: [],
  } as unknown as typeof state.terrain;
};

const createTool = (mapBrush: MapBrush | undefined, size = 4, onClasses: () => void = () => undefined) => {
  const sent: { patch: TerrainPatch; label: string; edits?: MapEdit[] }[] = [];
  const notices: string[] = [];
  const asked: string[][] = [];
  const classWidths = createClassWidths((names) => asked.push(names));
  const values: TerrainToolValues = {
    subTool: 'texture',
    brush: { ...DEFAULT_BRUSH, size, falloff: 'hard', softEdge: 0 },
    isClampedToBuildable: false,
    flattenHeight: undefined,
    noiseScale: 8,
    noiseSeed: 1,
    mode: 'impassable',
    flammability: 2,
    textureClass: CLASSES.indexOf(SAND),
    mapBrushName: mapBrush?.name,
    textureEdge: 'hard',
    textureMerge: 'outwards',
    softenMerge: 'auto',
    texturePaintMode: 'texture',
    isMarkingCliffs: true,
    cliffSlope: 9.8,
  };
  const options: TerrainToolOptions = { element: undefined as never, values, refresh: () => undefined, setOverlay: () => undefined };
  const getMapBrush = () => (values.mapBrushName === undefined ? undefined : listTextureBrushes(mapBrush ? [mapBrush] : []).find((each) => each.name === values.mapBrushName));
  const texturePaint = createTexturePaint({
    get brush() {
      return values.brush;
    },
    getHeights: () => state.heights,
    getTerrain: () => state.terrain,
    getEditRefusal: () => undefined,
    getTextureClass: () => values.textureClass,
    getEdge: () => values.textureEdge,
    getAutoPaintRules: () => [{ condition: 'heightAbove', value: -1000, textureClass: CLASSES.indexOf(MUD) }],
    getMapBrush,
    classWidths,
    setTextureClasses(classes) {
      state.terrain!.textures!.textureClasses = classes;
      onClasses();
    },
    getAddedClassWait: () => addedClassWait,
    isCliffTextureCleared: () => state.isCliffTextureCleared,
    onPicked: () => undefined,
    send: (patch, label, edits) => sent.push({ patch, label, ...(edits && { edits }) }),
    onChange: () => undefined,
  });
  const tool = createTerrainTool({
    options,
    texturePaint,
    getBandEdges: () => getMapBrush()?.bands?.edges,
    send: (patch, label) => sent.push({ patch, label }),
    onChange: () => undefined,
    onCursorChanged: () => undefined,
    notify: (message) => notices.push(message),
    getRules: () => ({ allowedHeightVariation: 0 }) as never,
  });
  const viewport = { element: { setPointerCapture: () => undefined, hasPointerCapture: () => false }, toWorld: (x: number, y: number) => [x, y] } as unknown as ToolViewport;
  const handler = tool.handlerFor(viewport);
  const pointer = (clientX: number, clientY: number) => ({ button: 0, altKey: false, shiftKey: false, clientX, clientY, pointerId: 1 }) as PointerEvent;
  const stroke = (from: [number, number], to = from) => {
    handler.pointerdown!(pointer(...from));
    handler.pointermove!(pointer(...to));
    handler.pointerup!(pointer(...to));
  };

  return { sent, notices, asked, classWidths, stroke, tool, handler, pointer, values };
};

const layout = createTileLayout(CLASSES);

const createSceneImages = () => {
  const drawnClasses = new Set([0, 1]);
  const drawn: [number, string][] = [];
  const images = createTerrainTypeImages({
    getClasses: () => state.terrain!.textures!.textureClasses,
    isDrawn: (textureClass) => drawnClasses.has(textureClass),
    draw(textureClass, image) {
      drawnClasses.add(textureClass);
      drawn.push([textureClass, 'missing' in image ? `flat: ${image.missing}` : `image ${image.color.width}`]);
    },
  });

  return { images, drawn };
};

const mossImage = () => ({
  kind: 'terrainTypeTexture' as const,
  name: 'Moss',
  path: 'art/terrain/moss.tga',
  bytes: encodeTga({ width: 128, height: 128, pixels: new Uint8Array(128 * 128 * 4).fill(90) }, false),
  missing: undefined,
});
const classAt = (x: number, y: number) => CLASSES[layout.getCell(state.terrain!.textures!.tiles[y * SIZE + x])!.textureClass].name;

suite('Map brush in Texture', () => {
  test('a banded brush paints its bands at the Texture tool\'s size, over the class and the auto-paint rules, as one patch named for it', () => {
    setPage();

    const { sent, stroke } = createTool(road());

    stroke([100, 200], [300, 200]);
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].label, 'Paint Road');
    assert.deepStrictEqual(Object.keys(sent[0].patch).filter((key) => !['rect', 'tiles', 'blends', 'extraBlends', 'cliffs', 'blendRecords', 'cliffRecords'].includes(key)), []);
    for (let x = 12; x <= 28; x++) {
      assert.strictEqual(classAt(x, 20), 'Gravel', `the middle line at ${x}`);
      assert.strictEqual(classAt(x, 23), 'Moss', `the verge at ${x}`);
      assert.strictEqual(classAt(x, 17), 'Moss', `the other verge at ${x}`);
      assert.strictEqual(classAt(x, 27), 'GrassA', `past the Texture size at ${x}`);
    }

    const names = new Set(Array.from({ length: SIZE * SIZE }, (_, at) => classAt(at % SIZE, Math.floor(at / SIZE))));

    assert.ok(!names.has('Sand') && !names.has('Mud'), 'neither the class nor the auto-paint rule painted');
  });

  test('a weighed brush covers its share of the brushed cells in patches and leaves the rest as they were', () => {
    setPage();

    const meadow = road({ name: 'Meadow', bands: undefined, texture: { textures: [{ name: 'Mud', weight: 50 }], edge: 'hard', radiusScale: 1 } });
    const { sent, stroke } = createTool(meadow, 16);

    stroke([200, 200]);
    assert.strictEqual(sent[0].label, 'Paint Meadow');

    let inside = 0;
    let mud = 0;

    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        if (Math.hypot(x - 20, y - 20) < 15) {
          inside++;
          mud += classAt(x, y) === 'Mud' ? 1 : 0;
          assert.ok(['Mud', 'GrassA'].includes(classAt(x, y)), `${classAt(x, y)} at ${x},${y}`);
        }
      }
    }
    assert.ok(mud / inside > 0.3 && mud / inside < 0.7, `mud on ${mud} of ${inside}`);
  });

  test('a texture the map lacks is added by the stroke, its class sent before the patch as one undo step, once the editor read its width (key test)', () => {
    setPage([GRASS, GRAVEL]);

    const { sent, notices, classWidths, stroke } = createTool(road());

    classWidths.receive({ kind: 'textureClassWidth', name: 'Moss', width: 2 });
    stroke([100, 200], [300, 200]);
    assert.deepStrictEqual(notices, []);
    assert.strictEqual(sent.length, 1, 'painted at once, not refused');
    assert.deepStrictEqual(sent[0].edits, [{ kind: 'textureClassAdd', name: 'Moss', width: 2, firstTile: 8 }]);
    assert.deepStrictEqual(state.terrain!.textures!.textureClasses, [GRASS, GRAVEL, MOSS], 'the page holds the class the editor will add, after the last');
    assert.strictEqual(classAt(20, 20), 'Gravel');
    assert.strictEqual(classAt(20, 23), 'Moss');

    stroke([100, 300], [300, 300]);
    assert.strictEqual(sent[1].edits, undefined);
  });

  test('a stroke whose texture\'s width is still being read waits and is painted once it arrives, asked for once (key test)', async () => {
    setPage([GRASS, GRAVEL]);

    const { sent, notices, asked, classWidths, stroke } = createTool(road());

    stroke([100, 200], [300, 200]);
    assert.deepStrictEqual(asked, [['Moss']]);
    assert.match(notices[0], /Reading the texture of Moss: the stroke is painted once it has arrived/);
    assert.strictEqual(sent.length, 0);
    assert.ok(Array.from({ length: SIZE * SIZE }, (_, at) => classAt(at % SIZE, Math.floor(at / SIZE))).every((name) => name === 'GrassA'), 'nothing drawn while it waits');

    stroke([100, 300], [300, 300]);
    assert.deepStrictEqual(asked, [['Moss']]);

    classWidths.receive({ kind: 'textureClassWidth', name: 'Moss', width: 2 });
    await settle();
    assert.strictEqual(sent.length, 2, 'both held strokes are painted, in order');
    assert.deepStrictEqual(sent[0].edits, [{ kind: 'textureClassAdd', name: 'Moss', width: 2, firstTile: 8 }]);
    assert.strictEqual(sent[1].edits, undefined, 'the class the first added serves the second');
    assert.strictEqual(classAt(20, 20), 'Gravel');
    assert.strictEqual(classAt(20, 33), 'Moss');
  });

  test('a texture the editor cannot add, or one past the tile budget, refuses the stroke and says why', async () => {
    setPage([GRASS, GRAVEL]);

    const missing = createTool(road());

    missing.classWidths.receive({ kind: 'textureClassWidth', name: 'Moss', refusal: 'Terrain type Moss is not in terrain.ini' });
    missing.stroke([200, 200]);
    assert.strictEqual(missing.sent.length, 0);
    assert.match(missing.notices[0], /paints Moss, which the map cannot take: Terrain type Moss is not in terrain.ini/);

    setPage([GRASS, { firstTile: 4, tileCount: 3088, width: 1, name: 'Gravel' }]);

    const full = createTool(road());

    full.classWidths.receive({ kind: 'textureClassWidth', name: 'Moss', width: 2 });
    full.stroke([200, 200]);
    assert.strictEqual(full.sent.length, 0);
    assert.match(full.notices[0], /cannot take: .*tiles/);
    assert.strictEqual(state.terrain!.textures!.textureClasses.length, 2);
  });

  test('a texture image that arrives while a stroke is under way is drawn on the class it added before the stroke ends (key test)', () => {
    setPage([GRASS, GRAVEL]);

    const { images, drawn } = createSceneImages();
    const { sent, classWidths, handler, pointer } = createTool(road(), 4, () => images.drawWaiting());

    classWidths.receive({ kind: 'textureClassWidth', name: 'Moss', width: 2 });
    handler.pointerdown!(pointer(100, 200));
    handler.pointermove!(pointer(200, 200));
    assert.strictEqual(classAt(10, 23), 'Moss', 'the first dab painted the added class');
    assert.deepStrictEqual(drawn, [], 'in flat colour while its image is on its way');

    images.preload(mossImage());
    assert.deepStrictEqual(drawn, [[2, 'image 128']], 'swapped in on the cells painted, at once');
    assert.strictEqual(sent.length, 0, 'the stroke is still under way');
    handler.pointerup!(pointer(200, 200));
    assert.strictEqual(sent.length, 1);
  });

  test('an image sent ahead of its class is drawn on the class a stroke adds, from its first dab (key test)', () => {
    setPage([GRASS, GRAVEL]);

    const { images, drawn } = createSceneImages();
    const { classWidths, handler, pointer } = createTool(road(), 4, () => images.drawWaiting());

    classWidths.receive({ kind: 'textureClassWidth', name: 'Moss', width: 2 });
    assert.strictEqual(images.preload(mossImage()), 0, 'no class of the type to draw yet');
    handler.pointerdown!(pointer(100, 200));
    assert.deepStrictEqual(drawn, [[2, 'image 128']]);
    handler.pointercancel!(pointer(100, 200));
  });

  test('a stroke given up takes back the classes it added', () => {
    setPage([GRASS, GRAVEL]);

    const { sent, classWidths, handler, pointer } = createTool(road());

    classWidths.receive({ kind: 'textureClassWidth', name: 'Moss', width: 2 });
    handler.pointerdown!(pointer(200, 200));
    assert.strictEqual(state.terrain!.textures!.textureClasses.length, 3);
    handler.pointercancel!(pointer(200, 200));
    assert.deepStrictEqual(state.terrain!.textures!.textureClasses, [GRASS, GRAVEL]);
    assert.strictEqual(sent.length, 0);
  });

  test('a stroke while Add texture… adds the class picked waits for it and paints it, not the class before', async () => {
    setPage([GRASS, GRAVEL]);

    let arrive: () => void = () => undefined;
    const { sent, notices, stroke, values } = createTool(undefined);

    values.textureClass = 1;
    addedClassWait = { reason: 'Adding the texture Moss to the map', done: new Promise<void>((resolve) => (arrive = resolve)) };
    try {
      stroke([200, 200]);
      assert.strictEqual(sent.length, 0);
      assert.match(notices[0], /Adding the texture Moss/);
      state.terrain!.textures!.textureClasses = [GRASS, GRAVEL, MOSS];
      values.textureClass = 2;
      addedClassWait = undefined;
      arrive();
      await settle();
    } finally {
      addedClassWait = undefined;
    }
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].label, 'Paint Moss');
    assert.strictEqual(classAt(20, 20), 'Moss');
  });

  test('a stroke leaves a cliff face as it was, paints the ground around it and lays no faces, whether auto-paint or a map brush paints', () => {
    for (const mapBrush of [undefined, road({ bands: undefined, texture: { textures: [{ name: 'Gravel', weight: 100 }], edge: 'hard', radiusScale: 1 } })]) {
      const samples = new Uint16Array(SIZE * SIZE).fill(10);

      samples.fill(10 + FACE, 21 * SIZE);
      setPage(CLASSES, samples);

      const textures = state.terrain!.textures!;
      const records = textures.cliffRecords as MapCliffRecord[];
      const face = 20 * SIZE + 20;
      const record: MapCliffRecord = { tile: GRASS.firstTile << 2, uvs: [0, 0.5, 0.25, 0.5, 0.25, 0, 0, 0], flip: 0, unknown: 0 };
      const tile = textures.tiles[face];
      const paintedClass = mapBrush ? 'Gravel' : 'Mud';

      records.push(record);
      (textures.cliffs as Uint32Array)[face] = 1;

      const isFaceAsItWas = () =>
        textures.tiles[face] === tile &&
        textures.cliffs[face] === 1 &&
        records.length === 1 &&
        records[0] === record &&
        getCellCliff(layout, records, 1, layout.getCell(tile)?.textureClass)?.textureClass === CLASSES.indexOf(GRASS);
      const { sent, handler, pointer } = createTool(mapBrush);

      handler.pointerdown!(pointer(200, 200));
      assert.ok(isFaceAsItWas(), `${paintedClass}: the face is as it was while the stroke is held`);
      assert.deepStrictEqual([classAt(19, 20), classAt(21, 20), classAt(20, 18)], [paintedClass, paintedClass, paintedClass], `${paintedClass}: the cells around it take the paint`);
      assert.deepStrictEqual([textures.cliffs[face - 1], textures.cliffs[face + 1]], [0, 0], `${paintedClass}: the steep cells beside it take no face`);
      handler.pointerup!(pointer(200, 200));
      assert.ok(isFaceAsItWas(), `${paintedClass}: the face is as it was after release`);
      assert.strictEqual(sent[0].patch.cliffRecords, undefined, `${paintedClass}: the patch lays no records`);
    }
  });

  test('the cursor shows the brush\'s band rings at the Texture tool\'s size, and none with the class picked', () => {
    setPage();

    const { tool, handler, pointer, values } = createTool(road({ bands: { mode: 'radial', edges: [0.25, 0.6, 1], ragged: 0, density: [100, 100, 100] } }), 8);

    handler.pointermove!(pointer(200, 200));
    assert.deepStrictEqual(tool.cursor?.bands, [20, 48]);
    values.mapBrushName = undefined;
    assert.strictEqual(tool.cursor?.bands, undefined);
  });

  test('the picker offers only the map brushes that paint a texture', () => {
    const offered = listTextureBrushes([road(), road({ name: 'Trees', texture: undefined }), road({ name: 'Bare', texture: { textures: [], edge: 'hard', radiusScale: 1 } })]);

    assert.deepStrictEqual(
      offered.map((mapBrush) => mapBrush.name),
      ['Road'],
    );
  });
});

suite('Brush strokes keep up with the pointer', () => {
  const global = globalThis as unknown as { requestAnimationFrame: (callback: FrameRequestCallback) => number; cancelAnimationFrame: (handle: number) => void };
  let frames: FrameRequestCallback[] = [];
  let saved: [typeof global.requestAnimationFrame, typeof global.cancelAnimationFrame];

  setup(() => {
    saved = [global.requestAnimationFrame, global.cancelAnimationFrame];
    global.requestAnimationFrame = (callback) => frames.push(callback);
    global.cancelAnimationFrame = () => (frames = []);
  });
  teardown(() => {
    [global.requestAnimationFrame, global.cancelAnimationFrame] = saved;
    frames = [];
  });

  const runFrame = () => frames.splice(0).forEach((callback) => callback(0));

  const strokeSlowly = (tool: ReturnType<typeof createTool>, from: number, to: number, check: (x: number) => void) => {
    tool.handler.pointerdown!(tool.pointer(from * 10, 200));
    for (let x = from + 1; x <= to; x++) {
      tool.handler.pointermove!(tool.pointer(x * 10, 200));
      runFrame();
      check(x);
    }
    tool.handler.pointerup!(tool.pointer(to * 10, 200));
  };

  test('a texture stroke paints out to the rim of the brush under the pointer every frame, not a dab spacing behind it (key test)', () => {
    setPage();

    const tool = createTool(undefined, 8);

    strokeSlowly(tool, 6, 30, (x) => assert.notStrictEqual(classAt(x + 8, 20), 'GrassA', `the rim ahead of the pointer at ${x}`));
    assert.strictEqual(tool.sent.length, 1);
  });

  test('a banded path stroke lays its middle band under the pointer every frame and keeps it on the line, with the verges on both sides (key test)', () => {
    setPage();

    const tool = createTool(road(), 8);

    strokeSlowly(tool, 6, 30, (x) => {
      assert.strictEqual(classAt(x, 20), 'Gravel', `the middle band under the pointer at ${x}`);
      assert.strictEqual(classAt(x + 3, 20), 'Gravel', `the middle band ahead of the pointer at ${x}`);
    });
    for (let x = 8; x <= 28; x++) {
      assert.strictEqual(classAt(x, 22), 'Gravel', `the middle band at ${x}`);
      assert.strictEqual(classAt(x, 18), 'Gravel', `the middle band's other side at ${x}`);
      assert.strictEqual(classAt(x, 25), 'Moss', `the verge at ${x}`);
      assert.strictEqual(classAt(x, 15), 'Moss', `the other verge at ${x}`);
    }
  });
});

suite('Cliff slope in the Terrain tool', () => {
  const getSteepest = () => {
    const { samples } = state.heights!;
    let steepest = 0;

    for (let y = 0; y < SIZE - 1; y++) {
      for (let x = 0; x < SIZE - 1; x++) {
        const corners = [samples[y * SIZE + x], samples[y * SIZE + x + 1], samples[(y + 1) * SIZE + x], samples[(y + 1) * SIZE + x + 1]];

        steepest = Math.max(steepest, Math.max(...corners) - Math.min(...corners));
      }
    }
    return steepest;
  };
  const countImpassable = () => state.terrain!.passability!.flags.filter((flags) => flags & 1).length;
  const raise = (isMarkingCliffs: boolean, cliffSlope: number) => {
    setPage();

    const { sent, stroke, values } = createTool(undefined);

    Object.assign(values, { subTool: 'raise', isMarkingCliffs, cliffSlope, brush: { ...values.brush, strength: 1 } });
    for (let count = 0; count < 4; count++) {
      stroke([200, 200]);
    }
    return sent;
  };

  test("a sculpt stroke marks cliffs by the options' slope, sends it unless it is the game's, and sends 0 with Mark cliffs off", () => {
    const sent = raise(true, 9.8);
    const steepest = getSteepest();

    assert.ok(steepest > 9.8 && steepest < 499, `the raise climbs ${steepest} a cell`);
    assert.ok(countImpassable() > 0, "the game's slope marks the raised edge");
    assert.strictEqual(sent[0].patch.cliffRange, undefined, "the game's slope is the store's default");

    const gentler = raise(true, Math.ceil(steepest) + 1);

    assert.strictEqual(countImpassable(), 0, 'a slope above the steepest marks nothing');
    assert.strictEqual(gentler[0].patch.cliffRange, Math.ceil(steepest) + 1);

    const unmarked = raise(false, 9.8);

    assert.strictEqual(countImpassable(), 0, 'Mark cliffs off leaves passability alone');
    assert.strictEqual(unmarked[0].patch.cliffRange, 0);

    const posted: { patch: TerrainPatch }[] = [];
    const edits = createTerrainEdits({
      getHeights: () => state.heights,
      getTerrain: () => state.terrain,
      post: (message) => posted.push(message as { patch: TerrainPatch }),
      onChange: () => undefined,
      onRefused: () => undefined,
    });

    edits.send(unmarked[0].patch, 'Raise terrain');
    assert.strictEqual(posted[0].patch.cliffRange, 0);
  });

  test('with Place cliffs automatically off a sculpt stroke lays no cliff faces and leaves those there alone', () => {
    const raiseWall = (isMarkingCliffs: boolean) => {
      const samples = new Uint16Array(SIZE * SIZE).fill(10);

      for (let y = 0; y < SIZE; y++) {
        samples.fill(10 + FACE, y * SIZE + 22, (y + 1) * SIZE);
      }
      setPage(CLASSES, samples);

      const cliffs = state.terrain!.textures!.cliffs as Uint32Array;
      const cliffRecords = state.terrain!.textures!.cliffRecords;

      cliffs[20 * SIZE + 20] = 1;
      (cliffRecords as MapCliffRecord[]).push({ tile: GRASS.firstTile << 2, uvs: [0, 0, 1, 0, 1, 1, 0, 1], flip: 0, unknown: 0 });

      const { sent, stroke, values } = createTool(undefined);

      Object.assign(values, { subTool: 'raise', isMarkingCliffs, brush: { ...values.brush, strength: 1 } });
      stroke([200, 200]);
      return { sent, cliffs, cliffRecords };
    };

    const marked = raiseWall(true);

    assert.ok(marked.sent.some(({ patch }) => Array.from(patch.cliffs ?? []).some((index) => index > 1)), 'on, the step the stroke moved takes cliff records');

    const unmarked = raiseWall(false);

    assert.ok(unmarked.sent.every(({ patch }) => patch.cliffs === undefined && patch.cliffRecords === undefined));
    assert.deepStrictEqual(Array.from(unmarked.cliffs).filter((index) => index > 0), [1], 'only the face there, with its record');
    assert.strictEqual(unmarked.cliffs[20 * SIZE + 20], 1);
    assert.strictEqual(unmarked.cliffRecords.length, 1);
  });

  test('a ramp steeper than the slope is warned of only while Mark cliffs is on', () => {
    const notify = (isMarkingCliffs: boolean) => {
      const samples = new Uint16Array(SIZE * SIZE).fill(10);

      for (let y = 0; y < SIZE; y++) {
        samples.fill(10 + FACE, y * SIZE + 24, (y + 1) * SIZE);
      }
      setPage(CLASSES, samples);

      const { notices, stroke, values } = createTool(undefined);

      Object.assign(values, { subTool: 'ramp', isMarkingCliffs });
      stroke([220, 200], [260, 200]);
      return notices;
    };

    assert.match(notify(true).join('\n'), /This ramp climbs/);
    assert.doesNotMatch(notify(false).join('\n'), /This ramp climbs/);
  });
});
