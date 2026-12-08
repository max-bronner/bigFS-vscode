import * as assert from 'assert';
import { applyMapEditSplices, type MapEdit } from '../../formats/map/mapEdit';
import { createMapEditStep } from '../../formats/map/mapEditStep';
import { parseMap, writeMap } from '../../formats/map/mapFile';
import type { MapRiver, MapStandingWater, MapStandingWave } from '../../formats/map/mapWater';
import { DEFAULT_LAKE, DEFAULT_RIVER, DEFAULT_WAVE } from '../../formats/map/mapWaterEdit';
import type { MapThingId } from '../../webview/map/mapSelection';
import type { MapView, TerrainView } from '../../webview/map/protocol';
import type { SelectOptions } from '../../webview/map/selectOptions';
import type { ToolHandler } from '../../webview/map/toolRouter';
import type { ToolViewport } from '../../webview/map/toolViewport';
import { buildWaterDelete, buildWaterMove } from '../../webview/map/waterEdits';
import { findLakeAt, listWaterInBox } from '../../webview/map/waterPick';
import { toWaterViews } from '../../features/map/waterSync';
import { buildStandingWaterPayload, buildTerrainMap } from './mapSynth';

const loadPage = () => {
  const global = globalThis as { acquireVsCodeApi?: () => unknown };

  global.acquireVsCodeApi ??= () => ({ postMessage: () => undefined, getState: () => undefined, setState: () => undefined });
  /* eslint-disable @typescript-eslint/no-require-imports */
  return {
    ...(require('../../webview/map/waterSelect') as typeof import('../../webview/map/waterSelect')),
    ...(require('../../webview/map/objectEdits') as typeof import('../../webview/map/objectEdits')),
    ...(require('../../webview/map/messaging') as typeof import('../../webview/map/messaging')),
    ...(require('../../webview/map/state') as typeof import('../../webview/map/state')),
  };
  /* eslint-enable @typescript-eslint/no-require-imports */
};

const { createWaterSelect, deleteSelected, state, vscode } = loadPage();

type Posted = MapEdit & { label: string; edits?: MapEdit[] };

const EXTENT = [0, 0, 1000, 1000] as const;
const SQUARE: [number, number][] = [[100, 100], [300, 100], [300, 300], [100, 300]];

const lake = (name: string, points: [number, number][], height = 40): MapStandingWater => ({ ...DEFAULT_LAKE, id: 1, name, points, height });
const river = (name: string, lines: MapRiver['lines']): MapRiver => ({ ...DEFAULT_RIVER, id: 1, name, lines, height: 30 });
const wave = (points: [number, number][]): MapStandingWave => ({ ...DEFAULT_WAVE, id: 1, name: 'Waves 1', points });

const terrainOf = (water: MapStandingWater[], rivers: MapRiver[] = [], waves: MapStandingWave[] = []): TerrainView => ({
  verticalScale: 1,
  textures: undefined,
  water,
  rivers,
  waves,
  lights: undefined,
  objectLights: undefined,
  overbright: undefined,
  environment: undefined,
});

const createViewport = (): ToolViewport => {
  const captured = new Set<number>();

  return {
    view: '2d',
    element: {
      setPointerCapture: (id: number) => captured.add(id),
      hasPointerCapture: (id: number) => captured.has(id),
      releasePointerCapture: (id: number) => captured.delete(id),
      classList: { toggle: () => undefined },
    } as unknown as HTMLElement,
    extent: EXTENT,
    toClient: (x, y) => [x, y],
    toWorld: (x, y) => (x >= 0 && y >= 0 && x <= 1000 && y <= 1000 ? [x, y] : undefined),
    getMarker: () => undefined,
    redraw: () => undefined,
    invalidate: () => undefined,
  };
};

const pointer = (clientX: number, clientY: number, extra: Partial<PointerEvent> = {}) =>
  ({ button: 0, altKey: false, shiftKey: false, ctrlKey: false, metaKey: false, pointerId: 1, clientX, clientY, ...extra }) as PointerEvent;

const key = (name: string, extra: Partial<KeyboardEvent> = {}) =>
  ({ key: name, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...extra }) as KeyboardEvent;

suite('Map water under the Select tool', () => {
  test('a lake is found by its inside, the smallest where lakes overlap, none outside', () => {
    const terrain = terrainOf([lake('Sea', [[0, 0], [1000, 0], [1000, 1000], [0, 1000]]), lake('Pond', SQUARE)]);

    assert.deepStrictEqual(findLakeAt(terrain, [200, 200]), { target: 'lake', index: 1 });
    assert.deepStrictEqual(findLakeAt(terrain, [500, 500]), { target: 'lake', index: 0 });
    assert.strictEqual(findLakeAt(terrainOf([lake('Pond', SQUARE)]), [500, 500]), undefined);
  });

  test('a box takes the bodies whose whole outline it holds, a river by its banks, none with a point behind the camera', () => {
    const terrain = terrainOf(
      [lake('Pond', SQUARE), lake('Far', [[600, 600], [900, 600], [900, 900]])],
      [river('Ford', [{ a: [100, 400], b: [100, 450] }, { a: [300, 400], b: [300, 450] }])],
      [wave([[150, 150], [250, 150]])],
    );
    const flat = (x: number, y: number): [number, number] => [x, y];

    assert.deepStrictEqual(listWaterInBox(terrain, flat, [50, 50, 350, 500]), ['water:0', 'river:0', 'wave:0']);
    assert.deepStrictEqual(listWaterInBox(terrain, flat, [50, 50, 260, 500]), ['wave:0']);
    assert.deepStrictEqual(listWaterInBox(terrain, (x, y) => (x > 250 ? undefined : [x, y]), [0, 0, 1000, 1000]), ['wave:0']);
  });

  test('a whole-body move is one undo step that gives back the bytes before it', () => {
    const build = () =>
      buildTerrainMap(2, 2, [], [
        {
          name: 'StandingWaterAreas',
          version: 2,
          payload: buildStandingWaterPayload([
            { name: 'Lake', height: 40, points: [[0, 0], [9, 0], [0, 9]] },
            { name: 'Pond', height: 20, points: [[0, 0], [5, 0], [0, 5]] },
          ]),
        },
      ]);
    const before = parseMap(build());
    const view = terrainOf(toWaterViews(before).water.map((area) => ({ ...area })));
    const batch = buildWaterMove(view, [{ thing: { target: 'lake', index: 0 }, shape: { points: [[10, 10], [19, 10], [10, 19]], height: 45 } }], EXTENT);

    assert.ok(!('refusal' in batch));
    assert.strictEqual(batch.label, 'Move lake Lake');

    const { map: after, splices } = applyMapEditSplices(before, { kind: 'batch', label: batch.label, edits: batch.edits } as MapEdit);
    const step = createMapEditStep(before, after, splices);

    assert.deepStrictEqual(toWaterViews(after).water[0].points, [[10, 10], [19, 10], [10, 19]]);
    assert.strictEqual(toWaterViews(after).water[0].height, 45);
    assert.deepStrictEqual(toWaterViews(after).water[1].points, toWaterViews(before).water[1].points);
    assert.deepStrictEqual([...step.undo(after).body], [...before.body]);
    assert.deepStrictEqual([...step.redo(before).body], [...after.body]);
    assert.deepStrictEqual([...writeMap(before)], [...build()]);

    const both = buildWaterDelete(view, [{ target: 'lake', index: 0 }, { target: 'lake', index: 1 }]);
    const emptied = applyMapEditSplices(before, { kind: 'batch', label: both.label, edits: both.edits } as MapEdit).map;

    assert.strictEqual(toWaterViews(emptied).water.length, 0);
  });

  suite('the Select tool\'s handler', () => {
    const posted: Posted[] = [];
    const notice = { textContent: '', hidden: true };
    const global = globalThis as { document?: unknown; window?: unknown; setTimeout: unknown };
    let saved: { document: unknown; window: unknown; setTimeout: unknown };
    const values = { snap: false, grid: 10, followGround: false };

    setup(() => {
      saved = { document: global.document, window: global.window, setTimeout: global.setTimeout };
      global.document = {
        getElementById: (id: string) => (id === 'notice' ? notice : null),
        body: { classList: { contains: () => false } },
      };
      global.window = { devicePixelRatio: 1 };
      global.setTimeout = () => 0;
      posted.length = 0;
      notice.textContent = '';
      values.followGround = false;
      vscode.postMessage = (message) => posted.push((message as { edit: Posted }).edit);
      state.readOnly = false;
      state.map = { objects: [], triggerAreas: [], waypointLinks: [], teams: [], sides: [] } as unknown as MapView;
      state.terrain = terrainOf([lake('Mere', SQUARE)], [river('Ford', [{ a: [500, 100], b: [500, 200] }, { a: [700, 100], b: [700, 200] }])]);
      state.selection = new Set();
    });

    teardown(() => {
      Object.assign(global, saved);
    });

    const create = () => {
      const reached: string[] = [];
      const inner: ToolHandler = {
        pointerdown: () => reached.push('down'),
        pointermove: () => undefined,
        pointerup: () => reached.push('up'),
      };
      const water = createWaterSelect({
        setSelection: (selection: Set<MapThingId>) => (state.selection = selection),
        options: { values, isSnapping: () => false } as unknown as SelectOptions,
        groundHeight: (x) => x / 10,
        previewWater: () => undefined,
        isActive: () => true,
        isShown: () => true,
        showHint: () => undefined,
      });
      const handler = water.wrap(inner, {
        viewport: createViewport(),
        getTargetAt: (x, y) => (Math.hypot(x - 800, y - 800) < 10 ? 'other' : x < 130 && y < 130 ? 'model' : undefined),
        isPlacing: () => false,
      });
      const click = (x: number, y: number, extra: Partial<PointerEvent> = {}) => {
        handler.pointerdown?.(pointer(x, y, extra));
        handler.pointerup?.(pointer(x, y, extra));
      };
      const drag = (from: [number, number], to: [number, number], extra: Partial<PointerEvent> = {}) => {
        handler.pointerdown?.(pointer(...from, extra));
        handler.pointermove?.(pointer((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, extra));
        handler.pointermove?.(pointer(...to, extra));
        handler.pointerup?.(pointer(...to, extra));
      };

      return { water, handler, reached, click, drag };
    };

    test('a click on an edge, even over a model, or inside a lake selects it, Shift adds a river by its bank, a marker, a model inside a lake or empty ground goes to the Select tool', () => {
      const { click, reached } = create();

      click(200, 102);
      assert.deepStrictEqual([...state.selection], ['water:0']);
      state.selection = new Set();
      click(150, 250);
      assert.deepStrictEqual([...state.selection], ['water:0']);
      click(600, 101, { shiftKey: true });
      assert.deepStrictEqual([...state.selection], ['water:0', 'river:0']);
      assert.deepStrictEqual(reached, []);
      click(800, 802);
      click(900, 500);
      state.selection = new Set();
      click(102, 120);
      assert.deepStrictEqual([...state.selection], ['water:0']);
      click(120, 120);
      assert.deepStrictEqual(reached, ['down', 'up', 'down', 'up', 'down', 'up']);
      assert.strictEqual(posted.length, 0);
    });

    test('a box over empty ground adds the bodies it holds to what the Select tool chose', () => {
      const { drag, reached } = create();

      drag([50, 450], [400, 50]);
      assert.deepStrictEqual(reached, ['down', 'up']);
      assert.deepStrictEqual([...state.selection], ['water:0']);
    });

    test('a drag moves the selected lake whole at its height, or rising with the ground under its shore under Follow ground, and a refused move puts it back', () => {
      const { drag } = create();

      state.selection = new Set(['water:0']);
      drag([150, 250], [250, 300]);
      assert.strictEqual(posted.length, 1);
      assert.strictEqual(posted[0].label, 'Move lake Mere');
      assert.deepStrictEqual(posted[0], {
        kind: 'waterSet',
        target: 'lake',
        index: 0,
        fields: { points: [[200, 150], [400, 150], [400, 350], [200, 350]] },
        label: 'Move lake Mere',
      });

      state.terrain!.water[0] = lake('Mere', SQUARE);
      values.followGround = true;
      drag([150, 250], [250, 300]);
      assert.deepStrictEqual((posted[1] as { fields: { height?: number } }).fields.height, 50);

      state.terrain!.water[0] = lake('Mere', SQUARE);
      values.followGround = false;
      drag([150, 250], [990, 250]);
      assert.strictEqual(posted.length, 2);
      assert.match(notice.textContent, /Outside the map/);
      assert.deepStrictEqual(state.terrain!.water[0].points, SQUARE);
    });

    test('the one body selected reshapes by its points, Insert adds after the point clicked last and Delete removes it', () => {
      const { drag, click, water } = create();

      state.selection = new Set(['water:0']);
      drag([300, 300], [350, 360]);
      assert.deepStrictEqual(posted[0], {
        kind: 'waterSet',
        target: 'lake',
        index: 0,
        fields: { points: [[100, 100], [300, 100], [350, 360], [100, 300]] },
        label: 'Move point of Mere',
      });

      state.terrain!.water[0] = lake('Mere', SQUARE);
      click(300, 100);
      assert.strictEqual(water.keydown(key('Insert')), true);
      assert.deepStrictEqual((posted[1] as { fields: { points: unknown } }).fields.points, [[100, 100], [300, 100], [300, 200], [300, 300], [100, 300]]);
      assert.strictEqual(posted[1].label, 'Add point to Mere');

      state.terrain!.water[0] = lake('Mere', SQUARE);
      assert.strictEqual(water.keydown(key('Delete')), true);
      assert.strictEqual(posted[2].label, 'Remove point of Mere');
      assert.strictEqual((posted[2] as { fields: { points: unknown[] } }).fields.points.length, 3);

      state.terrain!.water[0] = lake('Mere', [[100, 100], [300, 100], [300, 300]]);
      assert.strictEqual(water.keydown(key('Delete')), true);
      assert.strictEqual(posted.length, 3);
      assert.match(notice.textContent, /at least 3 points/);
    });

    test('Ctrl+arrows nudge the selected bodies as one step, and Delete removes them with the objects', () => {
      const { click, water } = create();

      click(200, 102);
      click(600, 101, { shiftKey: true });
      assert.strictEqual(water.keydown(key('ArrowRight', { ctrlKey: true, shiftKey: true })), true);
      assert.strictEqual(posted[0].kind, 'batch');
      assert.strictEqual(posted[0].label, 'Move 2 water things');
      assert.deepStrictEqual((posted[0].edits![0] as { fields: { points: unknown } }).fields.points, SQUARE.map(([x, y]) => [x + 10, y]));
      assert.strictEqual(water.keydown(key('ArrowRight')), false);

      deleteSelected();
      assert.strictEqual(posted[1].label, 'Delete 2 water things');
      assert.deepStrictEqual(posted[1].edits, [
        { kind: 'waterDelete', target: 'lake', index: 0 },
        { kind: 'waterDelete', target: 'river', index: 0 },
      ]);
      assert.strictEqual(state.selection.size, 0);
    });
  });
});
