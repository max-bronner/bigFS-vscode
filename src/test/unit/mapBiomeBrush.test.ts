import * as assert from 'assert';
import type * as vscode from 'vscode';
import { DEFAULT_OBJECT_LIMITS } from '../../formats/map/mapCheck';
import type { MapEdit } from '../../formats/map/mapEdit';
import { applyMapEdit } from '../../formats/map/mapEdit';
import { parseMap, writeMap } from '../../formats/map/mapFile';
import type { MapFile } from '../../formats/map/mapFile';
import type { TerrainPatch } from '../../formats/map/mapTerrain';
import { toTerrainPatchEdit } from '../../formats/map/terrainPatchEdit';
import {
  DEFAULT_SCATTER_OPTIONS,
  MAX_BRUSH_TEXTURES,
  MAP_BRUSH_VERSION,
  createScatterRow,
  formatMapBrushes,
  parseMapBrushes,
  readMapBrush,
  readMapBrushes,
  toStoredBrush,
} from '../../game/mapbrush/mapBrush';
import type { MapBrush } from '../../game/mapbrush/mapBrush';
import { PATCH_CELLS, getMixSeed, pickMixedClass, resolveTextureMix } from '../../game/terrain/textureMix';
import { createTileLayout, getStampedTile } from '../../game/terrain/tileLayout';
import type { SnapshotDocument } from '../../platform/webview/snapshotEditor';
import { DEFAULT_BRUSH } from '../../webview/map/brush/brushCore';
import type { ScatterToolHost } from '../../webview/map/scatterTool';
import type { ScatterToolOptions } from '../../webview/map/scatterToolOptions';
import type { ToolViewport } from '../../webview/map/toolViewport';
import { buildBlendTilePayload, buildTerrainMap } from './mapSynth';
import { requireWithVscode } from './requireWithVscode';

const loadPage = () => {
  const global = globalThis as { acquireVsCodeApi?: () => unknown; requestAnimationFrame?: unknown; cancelAnimationFrame?: unknown };

  global.acquireVsCodeApi ??= () => ({ postMessage: () => undefined, getState: () => undefined, setState: () => undefined });
  global.requestAnimationFrame ??= () => 0;
  global.cancelAnimationFrame ??= () => undefined;
  /* eslint-disable @typescript-eslint/no-require-imports */
  return {
    ...(require('../../webview/map/scatterTool') as typeof import('../../webview/map/scatterTool')),
    ...(require('../../webview/map/mapCheckView') as typeof import('../../webview/map/mapCheckView')),
    ...(require('../../webview/map/texturePicker') as typeof import('../../webview/map/texturePicker')),
    ...(require('../../webview/map/state') as typeof import('../../webview/map/state')),
    ...(require('../../webview/map/brush/classWidths') as typeof import('../../webview/map/brush/classWidths')),
  };
  /* eslint-enable @typescript-eslint/no-require-imports */
};

const { createClassWidths, createScatterTool, receiveCheckFacts, state } = loadPage();

const settle = () => new Promise((resolve) => setImmediate(resolve));

const { recordMapEdit } = requireWithVscode(
  {},
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  () => require('../../features/map/recordMapEdit') as typeof import('../../features/map/recordMapEdit'),
);

const GRASS = { firstTile: 0, tileCount: 4, width: 2, name: 'GrassA' };
const FOREST = { firstTile: 4, tileCount: 4, width: 2, name: 'ForestFloor' };
const ROCK = { firstTile: 8, tileCount: 4, width: 2, name: 'RockB' };
const SIZE = 40;

const forest = (changes: Partial<MapBrush> = {}): MapBrush => ({
  name: 'Forest',
  rows: [createScatterRow('Tree')],
  options: { ...DEFAULT_SCATTER_OPTIONS, size: 60, density: 30, spacing: 4, edgeFalloff: 0, avoidRoads: false, avoidFootprints: false },
  texture: { textures: [{ name: 'ForestFloor', weight: 100 }], edge: 'hard', radiusScale: 1.2 },
  ...changes,
});

const buildForestMap = (classes = [GRASS, FOREST, ROCK]): MapFile =>
  parseMap(
    buildTerrainMap(SIZE, SIZE, new Array(SIZE * SIZE).fill(10), [
      {
        name: 'BlendTileData',
        version: 18,
        payload: buildBlendTilePayload(18, {
          width: SIZE,
          height: SIZE,
          tiles: Array.from({ length: SIZE * SIZE }, (_, at) => getStampedTile(GRASS, at % SIZE, Math.floor(at / SIZE))),
          classes,
        }),
      },
      { name: 'ObjectsList', version: 3, payload: new Uint8Array(0) },
    ]),
  );

const setPage = (classes = [GRASS, FOREST, ROCK], samples?: Uint16Array) => {
  const cells = SIZE * SIZE;

  state.readOnly = false;
  state.heights = { width: SIZE, height: SIZE, border: 0, boundaries: [], samples: samples ?? new Uint16Array(cells).fill(10) };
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
    waves: [],
    lights: undefined,
    objectLights: undefined,
    overbright: undefined,
    environment: undefined,
  } as unknown as typeof state.terrain;
  state.map = { ...state.map, objects: [] };
  receiveCheckFacts({ kind: 'mapCheckFacts', facts: undefined as never, limits: DEFAULT_OBJECT_LIMITS });
};

let isApplying = false;

const createTool = (mapBrush: MapBrush) => {
  const sent: { patch?: TerrainPatch; edits: MapEdit[]; label: string }[] = [];
  const notices: string[] = [];
  const asked: string[][] = [];
  const classWidths = createClassWidths((names) => asked.push(names));
  const options: ScatterToolOptions = {
    element: undefined as never,
    values: { mapBrush, isEraseAll: false, brush: { ...DEFAULT_BRUSH, size: mapBrush.options.size / 10, softEdge: mapBrush.options.edgeFalloff / 100, falloff: 'smooth', strength: 1 } },
    getOptions: () => mapBrush.options,
    setBrushes: () => undefined,
    refresh: () => undefined,
    commit: () => undefined,
    showCount: () => undefined,
  };
  const host: ScatterToolHost = {
    options,
    send: (edits, label) => sent.push({ edits, label }),
    onGhostChanged: () => undefined,
    onCursorChanged: () => undefined,
    notify: (message) => notices.push(message),
    getModelReach: () => undefined,
    isApplying: () => isApplying,
    terrain: {
      onChange: () => undefined,
      sendWithPatch: (patch, edits, label) => sent.push({ patch, edits, label }),
      classWidths,
      setTextureClasses(classes) {
        state.terrain!.textures!.textureClasses = classes;
      },
    },
  };

  const tool = createScatterTool(host);
  const viewport = { element: { setPointerCapture: () => undefined, hasPointerCapture: () => false }, toWorld: (x: number, y: number) => [x, y] } as unknown as ToolViewport;
  const handler = tool.handlerFor(viewport);
  const stroke = (x: number, y: number, shiftKey = false) => {
    const event = { button: 0, altKey: false, shiftKey, clientX: x, clientY: y, pointerId: 1 } as PointerEvent;

    handler.pointerdown!(event);
    handler.pointerup!(event);
  };

  return { sent, notices, asked, classWidths, stroke, tool };
};

const classOf = (tile: number) => createTileLayout([GRASS, FOREST, ROCK]).getCell(tile)?.textureClass;

suite('Map biome brush', () => {
  suite('map brush format', () => {
    test('a map brush as the page sends it, without a version, keeps its texture part; a version 1 map brush lays objects only', () => {
      const read = readMapBrushes([{ name: 'Sent', rows: [{ template: 'Tree' }], options: {}, texture: { textures: [{ name: 'ForestFloor', weight: 60 }] } }]);

      assert.ok('brushes' in read);
      assert.deepStrictEqual(read.brushes[0].texture, { textures: [{ name: 'ForestFloor', weight: 60 }], edge: 'noise', radiusScale: 1.2 });

      const old = readMapBrushes([{ name: 'Old', rows: [{ template: 'Tree' }], options: {} }]);

      assert.ok('brushes' in old);
      assert.deepStrictEqual(Object.keys(old.brushes[0]), ['name', 'rows', 'options']);
    });

    test('a map brush with a texture part writes its version and reads back the same', () => {
      const mapBrush = forest({ texture: { textures: [{ name: 'ForestFloor', weight: 70 }, { name: 'RockB', weight: 1, condition: 'slopeAbove', value: 25 }], edge: 'noise', radiusScale: 1.2 } });
      const text = formatMapBrushes([mapBrush]);
      const read = parseMapBrushes(text);

      assert.strictEqual(JSON.parse(text).brushes[0].version, MAP_BRUSH_VERSION);
      assert.strictEqual(toStoredBrush(mapBrush).version, MAP_BRUSH_VERSION);
      assert.ok('brushes' in read);
      assert.deepStrictEqual(read.brushes, [mapBrush]);
    });

    test('the texture part is clamped, an empty one dropped and a bad one refused', () => {
      const read = readMapBrush({
        version: 2,
        name: 'Clamp',
        rows: [],
        texture: { textures: [{ name: ' Sand ', weight: 900, condition: 'heightAbove', value: 1e9 }, { name: 'Mud', condition: 'spin' }], edge: 'zigzag', radiusScale: 9 },
      });

      assert.ok('mapBrush' in read);
      assert.deepStrictEqual(read.mapBrush.texture, {
        textures: [{ name: 'Sand', weight: 100, condition: 'heightAbove', value: 5000 }, { name: 'Mud', weight: 50 }],
        edge: 'noise',
        radiusScale: 2,
      });

      const empty = readMapBrush({ version: 2, name: 'Empty', rows: [], texture: { textures: [] } });

      assert.ok('mapBrush' in empty && empty.mapBrush.texture === undefined);
      for (const texture of [
        { textures: [{ name: 'Two words' }] },
        { textures: [{ weight: 3 }] },
        { textures: Array.from({ length: MAX_BRUSH_TEXTURES + 1 }, () => ({ name: 'A' })) },
        { textures: 'ForestFloor' },
      ]) {
        assert.ok('error' in readMapBrush({ version: 2, name: 'Bad', rows: [], texture }), JSON.stringify(texture));
      }
    });
  });

  suite('texture mix', () => {
    test('resolves terrain types into the map classes by name and lists those it lacks', () => {
      const part = { textures: [{ name: 'forestfloor', weight: 60 }, { name: 'Sand', weight: 40 }, { name: 'RockB', weight: 1, condition: 'slopeAbove' as const, value: 30 }], edge: 'soft' as const, radiusScale: 1 };
      const { mix, missing } = resolveTextureMix(part, [GRASS, FOREST, ROCK], 1);

      assert.deepStrictEqual(missing, ['Sand']);
      assert.deepStrictEqual(mix.weighted, [{ textureClass: 1, weight: 60 }]);
      assert.deepStrictEqual(mix.rules, [{ condition: 'slopeAbove', value: 30, textureClass: 2 }]);
    });

    test('a rule wins over the weighed textures and ranks above them', () => {
      const mix = { rules: [{ condition: 'slopeAbove' as const, value: 30, textureClass: 2 }], weighted: [{ textureClass: 1, weight: 100 }], seed: 3 };
      const weighed = pickMixedClass(mix, { slope: 10, height: 0 }, 0, 0)!;

      assert.deepStrictEqual(pickMixedClass(mix, { slope: 45, height: 0 }, 0, 0), { textureClass: 2, rank: 3 });
      assert.strictEqual(weighed.textureClass, 1);
      assert.ok(weighed.rank === 1 || weighed.rank === 2);
      assert.strictEqual(pickMixedClass({ ...mix, weighted: [] }, { slope: 10, height: 0 }, 0, 0), undefined);
    });

    test('a weight is the share of the cells its texture covers, the rest left as they were, in patches', () => {
      const flat = { slope: 0, height: 0 };
      const side = 200;
      const share = (weighted: { textureClass: number; weight: number }[]) => {
        const mix = { rules: [], weighted, seed: getMixSeed('Meadow') };
        const counts = new Map<number | undefined, number>();
        let alike = 0;

        for (let y = 0; y < side; y++) {
          for (let x = 0; x < side; x++) {
            const picked = pickMixedClass(mix, flat, x, y)?.textureClass;

            counts.set(picked, (counts.get(picked) ?? 0) + 1);
            alike += x > 0 && picked === pickMixedClass(mix, flat, x - 1, y)?.textureClass ? 1 : 0;
          }
        }
        return { get: (key: number | undefined) => (counts.get(key) ?? 0) / (side * side), alike: alike / (side * (side - 1)) };
      };

      const half = share([{ textureClass: 1, weight: 50 }]);

      assert.ok(Math.abs(half.get(1) - 0.5) < 0.06, `covered ${half.get(1)}`);
      assert.ok(Math.abs(half.get(undefined) - 0.5) < 0.06, `left ${half.get(undefined)}`);
      assert.ok(half.alike > 0.7, `alike ${half.alike}`);

      const two = share([{ textureClass: 1, weight: 30 }, { textureClass: 2, weight: 20 }]);

      assert.ok(Math.abs(two.get(1) - 0.3) < 0.06 && Math.abs(two.get(2) - 0.2) < 0.06 && Math.abs(two.get(undefined) - 0.5) < 0.06);

      const over = share([{ textureClass: 1, weight: 100 }, { textureClass: 2, weight: 100 }]);

      assert.strictEqual(over.get(undefined), 0);
      assert.ok(Math.abs(over.get(1) - 0.5) < 0.06);
      assert.strictEqual(share([{ textureClass: 1, weight: 100 }]).get(1), 1);
    });


    test('weighed textures fall in patches, in their shares, the same for the same seed', () => {
      const mix = { rules: [], weighted: [{ textureClass: 0, weight: 75 }, { textureClass: 1, weight: 25 }], seed: getMixSeed('Forest') };
      const flat = { slope: 0, height: 0 };
      let first = 0;
      let same = 0;
      const side = 200;

      for (let y = 0; y < side; y++) {
        for (let x = 0; x < side; x++) {
          const picked = pickMixedClass(mix, flat, x, y)!.textureClass;

          first += picked === 0 ? 1 : 0;
          same += x > 0 && picked === pickMixedClass(mix, flat, x - 1, y)!.textureClass ? 1 : 0;
          assert.strictEqual(picked, pickMixedClass(mix, flat, x, y)!.textureClass);
        }
      }
      assert.ok(Math.abs(first / (side * side) - 0.75) < 0.05, `share ${first / (side * side)}`);
      assert.ok(same / (side * (side - 1)) > 1 - 1 / PATCH_CELLS, `alike ${same / (side * (side - 1))}`);
    });
  });

  suite('combined stroke', () => {
    test('one stroke paints the texture and lays the objects on it, sent as one batch named for the map brush', () => {
      setPage();

      const { sent, stroke } = createTool(forest());

      stroke(200, 200);
      assert.strictEqual(sent.length, 1);

      const [{ patch, edits, label }] = sent;

      assert.strictEqual(label, 'Paint Forest');
      assert.ok(Array.from(patch?.tiles ?? []).some((tile) => classOf(tile) === 1), 'forest floor painted');
      assert.ok(edits.length > 3, `${edits.length} objects`);
      for (const edit of edits) {
        assert.strictEqual(edit.kind, 'objectAdd');

        const { x, y } = edit as Extract<MapEdit, { kind: 'objectAdd' }>;

        assert.strictEqual(classOf(state.terrain!.textures!.tiles[Math.floor(y / 10) * SIZE + Math.floor(x / 10)]), 1, `object at ${x},${y} on forest floor`);
      }
      assert.strictEqual(classOf(state.terrain!.textures!.tiles[20 * SIZE + 26]), 1);
      assert.strictEqual(classOf(state.terrain!.textures!.tiles[20 * SIZE + 28]), 0);
    });

    test('a texture at 50 paints about half the brushed cells, and objects stand on both halves', () => {
      setPage();

      const { sent, stroke } = createTool(forest({ texture: { textures: [{ name: 'ForestFloor', weight: 50 }], edge: 'hard', radiusScale: 1 } }));

      stroke(200, 200);

      const tiles = state.terrain!.textures!.tiles;
      let inside = 0;
      let forestCells = 0;

      for (let y = 0; y < SIZE; y++) {
        for (let x = 0; x < SIZE; x++) {
          if (Math.hypot(x + 0.5 - 20, y + 0.5 - 20) < 5.5) {
            inside++;
            forestCells += classOf(tiles[y * SIZE + x]) === 1 ? 1 : 0;
          }
        }
      }
      assert.ok(forestCells / inside > 0.2 && forestCells / inside < 0.8, `covered ${forestCells} of ${inside}`);

      const grounds = new Set(
        sent[0].edits.map((edit) => {
          const { x, y } = edit as Extract<MapEdit, { kind: 'objectAdd' }>;

          return classOf(tiles[Math.floor(y / 10) * SIZE + Math.floor(x / 10)]);
        }),
      );

      assert.deepStrictEqual([...grounds].sort(), [0, 1]);
    });

    test('a soft edge sinks some painted edge cells under the old ground and lays the rest over it, seeded per stroke', () => {
      const look = () => {
        setPage();

        const { stroke } = createTool(forest({ rows: [], texture: { textures: [{ name: 'ForestFloor', weight: 100 }], edge: 'soft', radiusScale: 1 } }));

        stroke(200, 200);

        const { tiles, blends, blendRecords } = state.terrain!.textures!;
        const sunk: number[] = [];
        let over = 0;

        for (let at = 0; at < SIZE * SIZE; at++) {
          const record = blends[at] > 0 ? blendRecords[blends[at] - 1] : undefined;
          const blended = record && classOf(record.tile);

          if (classOf(tiles[at]) === 1 && blended === 0) {
            sunk.push(at);
          } else if (classOf(tiles[at]) === 0 && blended === 1) {
            over++;
          }
        }
        return { sunk, over };
      };
      const random = Math.random;
      const seeds = [0.25, 0.75];
      let first: ReturnType<typeof look>;
      let second: ReturnType<typeof look>;

      Math.random = () => seeds[0];
      try {
        first = look();
        Math.random = () => seeds[1];
        second = look();
      } finally {
        Math.random = random;
      }

      assert.ok(first.sunk.length > 2, `${first.sunk.length} painted cells under the grass`);
      assert.ok(first.over > 2, `${first.over} grass cells under the forest floor`);
      assert.notDeepStrictEqual(first.sunk, second.sunk);
    });

    test('Capture area turns the next drag into a rectangle, shown as the ghost while held, and hands its corners over', () => {
      setPage();

      const { tool, sent } = createTool(forest());
      const captured: [number, number][][] = [];
      const viewport = { element: { setPointerCapture: () => undefined, hasPointerCapture: () => false }, toWorld: (x: number, y: number) => [x, y] } as unknown as ToolViewport;
      const handler = tool.handlerFor(viewport);

      tool.startCapture((corners) => captured.push(corners));
      assert.ok(tool.isCapturing());
      handler.pointerdown!({ button: 0, altKey: false, shiftKey: false, clientX: 100, clientY: 100, pointerId: 1 } as PointerEvent);
      assert.ok(tool.ghost, 'the capture shows while held');
      handler.pointerup!({ button: 0, altKey: false, shiftKey: false, clientX: 250, clientY: 180, pointerId: 1 } as PointerEvent);
      assert.deepStrictEqual(captured, [[[100, 100], [250, 100], [250, 180], [100, 180]]]);
      assert.strictEqual(sent.length, 0, 'nothing painted');
      assert.ok(!tool.isCapturing() && tool.ghost === undefined);

      tool.startCapture(() => assert.fail('a cancelled capture hands nothing over'));
      assert.strictEqual(tool.cancel(), true);
      assert.ok(!tool.isCapturing());
    });

    test('objects keep off cells a rule left unpainted', () => {
      const samples = new Uint16Array(SIZE * SIZE).fill(10);

      for (let y = 0; y < SIZE; y++) {
        for (let x = 21; x < SIZE; x++) {
          samples[y * SIZE + x] = 100;
        }
      }
      setPage(undefined, samples);

      const { sent, stroke } = createTool(forest({ texture: { textures: [{ name: 'ForestFloor', weight: 50, condition: 'heightBelow', value: 50 }], edge: 'hard', radiusScale: 1.2 } }));

      stroke(200, 200);

      const adds = sent[0].edits as Extract<MapEdit, { kind: 'objectAdd' }>[];

      assert.ok(adds.length > 0);
      assert.ok(adds.every((edit) => edit.x < 200), 'every object on the low, painted half');
    });

    test('the batch applies as one undo step, and its undo puts back both the texture and the objects', () => {
      setPage();

      const { sent, stroke } = createTool(forest());

      stroke(200, 200);

      const document: SnapshotDocument<MapFile> = { uri: { path: '/maps/a/a.map' } as vscode.Uri, snapshot: buildForestMap(), isReadOnly: false, views: new Set(), dispose: () => undefined };
      const before = document.snapshot;
      const steps: { label?: string; undo: () => void }[] = [];
      const [{ patch, edits, label }] = sent;

      recordMapEdit({ fire: (event: { label?: string; undo: () => void }) => steps.push(event) }, document, toTerrainPatchEdit(patch!, edits, label));
      assert.deepStrictEqual(steps.map((step) => step.label), ['Paint Forest']);
      assert.strictEqual(document.snapshot.objects.length, edits.length);
      assert.ok(Array.from(document.snapshot.blendTiles!.tiles).some((tile) => classOf(tile) === 1));
      steps[0].undo();
      assert.deepStrictEqual(writeMap(document.snapshot), writeMap(before));
      assert.strictEqual(document.snapshot.objects.length, 0);
      assert.ok(Array.from(document.snapshot.blendTiles!.tiles).every((tile) => classOf(tile) === 0));
    });

    test('a patch without edits stays a lone terrain patch', () => {
      const patch: TerrainPatch = { rect: { x: 0, y: 0, width: 1, height: 1 }, tiles: [getStampedTile(FOREST, 0, 0)] };

      assert.deepStrictEqual(toTerrainPatchEdit(patch, undefined, 'Paint'), { ...patch, kind: 'terrainPatch', label: 'Paint' });
      assert.strictEqual(toTerrainPatchEdit(patch, 'not a list').kind, 'terrainPatch');
      assert.strictEqual(applyMapEdit(buildForestMap(), toTerrainPatchEdit(patch, [])).blendTiles!.tiles[0], getStampedTile(FOREST, 0, 0));
    });

    test('Shift erases objects only and leaves the texture', () => {
      setPage();

      const tiles = state.terrain!.textures!.tiles;

      state.map = { ...state.map, objects: [{ index: 0, x: 200, y: 200, z: 0, angle: 0, flags: 0, template: 'Tree', properties: [] }] as typeof state.map.objects };

      const before = Array.from(tiles as ArrayLike<number>);
      const { sent, stroke } = createTool(forest());

      stroke(200, 200, true);
      assert.strictEqual(sent.length, 1);
      assert.strictEqual(sent[0].patch, undefined);
      assert.strictEqual(sent[0].label, 'Erase 1 object');
      assert.deepStrictEqual(sent[0].edits, [{ kind: 'objectDelete', index: 0 }]);
      assert.deepStrictEqual(Array.from(tiles as ArrayLike<number>), before);
    });

    test('a stroke is refused while the last is applied, and its objects are numbered and deleted by uniqueID', () => {
      setPage();
      state.map = {
        ...state.map,
        objects: [{ index: 0, x: 200, y: 200, z: 0, angle: 0, flags: 0, template: 'Tree', properties: [{ key: 'uniqueID', value: { type: 'string', value: 'Tree 4' } }] }] as typeof state.map.objects,
      };

      const { sent, notices, stroke } = createTool(forest({ texture: undefined }));

      isApplying = true;
      stroke(200, 200, true);
      isApplying = false;
      assert.strictEqual(sent.length, 0);
      assert.match(notices.join(' '), /still being applied/);
      stroke(200, 200, true);
      assert.deepStrictEqual(sent[0].edits, [{ kind: 'objectDelete', index: 0, uniqueID: 'Tree 4' }]);
      stroke(200, 200);
      assert.ok(sent[1].edits.length);
      assert.ok(sent[1].edits.every((each) => each.kind === 'objectAdd' && each.isNumbered));
    });

    test('a texture-only map brush paints texture, an objects-only one scatters as before', () => {
      setPage();

      const textureOnly = createTool(forest({ rows: [] }));

      textureOnly.stroke(200, 200);
      assert.strictEqual(textureOnly.sent[0].label, 'Paint Forest');
      assert.ok(textureOnly.sent[0].patch);
      assert.deepStrictEqual(textureOnly.sent[0].edits, []);

      setPage();

      const objectsOnly = createTool(forest({ texture: undefined }));

      objectsOnly.stroke(200, 200);
      assert.strictEqual(objectsOnly.sent[0].patch, undefined);
      assert.match(objectsOnly.sent[0].label, /^Scatter \d+ objects$/);
    });

    test('a texture the map lacks waits for its width, then the stroke adds its class with the patch and the objects as one undo step (key test)', async () => {
      const rock = { ...ROCK, firstTile: 4 };

      setPage([GRASS, rock]);

      const { sent, notices, asked, classWidths, stroke } = createTool(forest());

      stroke(200, 200);
      assert.deepStrictEqual(asked, [['ForestFloor']]);
      assert.match(notices[0], /Reading the texture of ForestFloor/);
      assert.strictEqual(sent.length, 0);

      classWidths.receive({ kind: 'textureClassWidth', name: 'ForestFloor', width: 2 });
      await settle();
      assert.strictEqual(sent.length, 1, 'the held stroke is painted once the width arrives');

      const [{ patch, edits, label }] = sent;

      assert.deepStrictEqual(edits[0], { kind: 'textureClassAdd', name: 'ForestFloor', width: 2, firstTile: 8 });
      assert.ok(edits.slice(1).length > 0 && edits.slice(1).every((edit) => edit.kind === 'objectAdd'));

      const document: SnapshotDocument<MapFile> = { uri: { path: '/maps/a/a.map' } as vscode.Uri, snapshot: buildForestMap([GRASS, rock]), isReadOnly: false, views: new Set(), dispose: () => undefined };
      const before = document.snapshot;
      const steps: { label?: string; undo: () => void }[] = [];

      recordMapEdit({ fire: (event: { label?: string; undo: () => void }) => steps.push(event) }, document, toTerrainPatchEdit(patch!, edits, label));
      assert.deepStrictEqual(steps.map((step) => step.label), ['Paint Forest']);
      assert.deepStrictEqual(document.snapshot.blendTiles!.textureClasses, state.terrain!.textures!.textureClasses);
      assert.ok(Array.from(document.snapshot.blendTiles!.tiles).some((tile) => createTileLayout(document.snapshot.blendTiles!.textureClasses).getCell(tile)?.textureClass === 2));
      steps[0].undo();
      assert.deepStrictEqual(writeMap(document.snapshot), writeMap(before));
    });

    test('a texture past the tile budget refuses the stroke and says why', () => {
      setPage([GRASS, { firstTile: 4, tileCount: 3091, width: 1, name: 'Huge' }]);

      const full = createTool(forest());

      full.classWidths.receive({ kind: 'textureClassWidth', name: 'ForestFloor', width: 2 });
      full.stroke(200, 200);
      assert.strictEqual(full.sent.length, 0);
      assert.match(full.notices[0], /cannot take: .*tiles/);
    });

    test('a hard object limit stops the stroke, texture and objects alike, and what it did is still one batch', () => {
      setPage();
      receiveCheckFacts({ kind: 'mapCheckFacts', facts: undefined as never, limits: { ...DEFAULT_OBJECT_LIMITS, total: { soft: 2, hard: 3 } } });

      const { sent, notices, stroke } = createTool(forest());

      stroke(200, 200);
      assert.strictEqual(sent.length, 1);
      assert.strictEqual(sent[0].edits.length, 3);
      assert.ok(sent[0].patch);
      assert.match(notices.join('\n'), /hard limit of 3.*the stroke stops here/);
    });
  });
});
