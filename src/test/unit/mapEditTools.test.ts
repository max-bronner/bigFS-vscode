import * as assert from 'assert';
import type { MapEdit } from '../../formats/map/mapEdit';
import type { MapThingId } from '../../webview/map/mapSelection';
import type { MapView, ObjectView, TriggerAreaView } from '../../webview/map/protocol';
import type { ToolViewport } from '../../webview/map/toolViewport';
import type { OverlayPass } from '../../webview/map/overlayPass';
import type { TerrainScene } from '../../webview/map/terrainScene';
import type { SceneFrame } from '../../webview/map/terrainFrame';
import { getOverlayGrid } from '../../game/terrain/groundOverlay';

const loadPage = () => {
  const global = globalThis as { acquireVsCodeApi?: () => unknown };

  global.acquireVsCodeApi ??= () => ({ postMessage: () => undefined, getState: () => undefined, setState: () => undefined });
  /* eslint-disable @typescript-eslint/no-require-imports */
  return {
    ...(require('../../webview/map/areaTool') as typeof import('../../webview/map/areaTool')),
    ...(require('../../webview/map/waypointTool') as typeof import('../../webview/map/waypointTool')),
    ...(require('../../webview/map/objectEdits') as typeof import('../../webview/map/objectEdits')),
    ...(require('../../webview/map/messaging') as typeof import('../../webview/map/messaging')),
    ...(require('../../webview/map/state') as typeof import('../../webview/map/state')),
    ...(require('../../webview/map/mapOverlays3d') as typeof import('../../webview/map/mapOverlays3d')),
  };
  /* eslint-enable @typescript-eslint/no-require-imports */
};

const { NO_POINT_ACTIVE, NO_WAYPOINT_SELECTED, createAreaTool, createMapOverlays3d, createWaypointTool, settlePendingAdditions, state, vscode } = loadPage();

type Posted = MapEdit & { label: string };

const waypoint = (index: number, id: number, x: number): ObjectView => ({
  index,
  x,
  y: 900,
  z: 0,
  angle: 0,
  flags: 0,
  template: '*Waypoints/Waypoint',
  properties: [
    { key: 'waypointID', value: { type: 'int', value: id } },
    { key: 'waypointName', value: { type: 'string', value: `Waypoint ${id}` } },
  ],
});

const tree = (index: number): ObjectView => ({ index, x: 800, y: 800, z: 0, angle: 0, flags: 0, template: 'Tree', properties: [] });

const PENTAGON: [number, number][] = [
  [100, 100],
  [300, 100],
  [350, 250],
  [200, 350],
  [50, 250],
];

const buildView = (): MapView =>
  ({
    objects: [waypoint(0, 1, 600), tree(1)],
    triggerAreas: [{ name: 'Camp', id: 0, points: PENTAGON.map(([x, y]) => [x, y]) }] as TriggerAreaView[],
    waypointLinks: [],
    teams: [],
    sides: [],
  }) as unknown as MapView;

const createViewport = () => {
  const captured = new Set<number>();
  const element = {
    setPointerCapture: (id: number) => captured.add(id),
    hasPointerCapture: (id: number) => captured.has(id),
    releasePointerCapture: (id: number) => captured.delete(id),
    classList: { toggle: () => undefined },
  };
  const viewport: ToolViewport = {
    view: '2d',
    element: element as unknown as HTMLElement,
    extent: [0, 0, 1000, 1000],
    toClient: (x, y) => [x, y],
    toWorld: (x, y) => (x >= 0 && y >= 0 && x <= 1000 && y <= 1000 ? [x, y] : undefined),
    getMarker: (index) => {
      const object = state.map.objects[index];

      return object && { at: [object.x, object.y], top: [object.x, object.y - 20] };
    },
    redraw: () => undefined,
    invalidate: () => undefined,
  };

  return { captured, viewport };
};

const pointer = (clientX: number, clientY: number, extra: Partial<PointerEvent> = {}) =>
  ({ button: 0, altKey: false, shiftKey: false, ctrlKey: false, metaKey: false, pointerId: 1, clientX, clientY, ...extra }) as PointerEvent;

const key = (name: string, extra: Partial<KeyboardEvent> = {}) =>
  ({ key: name, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...extra }) as KeyboardEvent;

suite('Map edit tools', () => {
  const posted: Posted[] = [];
  const notice = { textContent: '', hidden: true };
  const selections: Set<MapThingId>[] = [];
  const global = globalThis as { document?: unknown; window?: unknown; setTimeout: unknown };
  let saved: { document: unknown; window: unknown; setTimeout: unknown };

  setup(() => {
    saved = { document: global.document, window: global.window, setTimeout: global.setTimeout };
    global.document = {
      getElementById: (id: string) => (id === 'notice' ? notice : null),
      createElement: () => ({ setAttribute: () => undefined, getContext: () => null, remove: () => undefined }),
      body: { classList: { contains: () => false } },
    };
    global.window = { devicePixelRatio: 1 };
    global.setTimeout = () => 0;
    posted.length = 0;
    selections.length = 0;
    notice.textContent = '';
    vscode.postMessage = (message) => posted.push((message as { edit: Posted }).edit);
    state.readOnly = false;
    state.map = buildView();
    state.selection = new Set();
    state.pendingSelection = undefined;
    state.pendingArrival = undefined;
  });

  teardown(() => {
    Object.assign(global, saved);
  });

  const setSelection = (selection: Set<MapThingId>) => {
    selections.push(selection);
    state.selection = selection;
  };

  suite('the Areas tool', () => {
    const create = () => {
      const tool = createAreaTool({ options: { element: {} as HTMLElement, prefix: '', isSnapping: () => false }, setSelection, onDrawingChanged: () => undefined });
      const { captured, viewport } = createViewport();
      const handler = tool.handlerFor(viewport);
      const click = (x: number, y: number) => {
        handler.pointerdown?.(pointer(x, y));
        handler.pointerup?.(pointer(x, y));
      };

      return { tool, handler, captured, click };
    };

    test('Delete with no point clicked removes nothing, the area least of all, and says to click a point', () => {
      const { tool } = create();

      state.selection = new Set(['area:0']);
      assert.strictEqual(tool.keydown(key('Delete')), true);
      assert.deepStrictEqual(posted, []);
      assert.strictEqual(notice.textContent, NO_POINT_ACTIVE);
    });

    test('Delete removes the point clicked last, and the next point is the one a second Delete removes', () => {
      const { tool, click } = create();

      state.selection = new Set(['area:0']);
      click(300, 100);
      assert.strictEqual(tool.picture.activeVertex, 1);
      tool.keydown(key('Delete'));

      assert.strictEqual(posted.length, 1);
      assert.deepStrictEqual((posted[0] as Extract<MapEdit, { kind: 'areaSet' }>).points, [PENTAGON[0], PENTAGON[2], PENTAGON[3], PENTAGON[4]]);
      assert.strictEqual(posted[0].label, 'Remove point of Camp');
      assert.strictEqual(tool.picture.activeVertex, 1);

      state.map = { ...state.map, triggerAreas: [{ name: 'Camp', id: 0, points: [PENTAGON[0], PENTAGON[2], PENTAGON[3], PENTAGON[4]].map(([x, y]) => [Math.fround(x + 0.001), y]) }] };
      tool.keydown(key('Delete'));
      assert.strictEqual(posted.length, 2);
      assert.strictEqual((posted[1] as Extract<MapEdit, { kind: 'areaSet' }>).points?.length, 3);
    });

    test('removing the last point makes the first the active one', () => {
      const { tool, click } = create();

      state.selection = new Set(['area:0']);
      click(50, 250);
      tool.keydown(key('Delete'));
      assert.strictEqual(tool.picture.activeVertex, 0);
    });

    test('a change of selection, or a map that changed the area, leaves no point active', () => {
      const { tool, click } = create();

      state.selection = new Set(['area:0']);
      click(300, 100);
      tool.forgetActivePoint();
      assert.strictEqual(tool.picture.activeVertex, undefined);
      tool.keydown(key('Delete'));
      assert.deepStrictEqual(posted, []);

      click(300, 100);
      state.map = { ...state.map, triggerAreas: [{ name: 'Camp', id: 0, points: PENTAGON.map(([x, y]): [number, number] => [x + 5, y]) }] };
      assert.strictEqual(tool.picture.activeVertex, undefined);
      tool.keydown(key('Delete'));
      assert.deepStrictEqual(posted, []);
      assert.strictEqual(notice.textContent, NO_POINT_ACTIVE);
    });

    test('Delete leaves the objects Select left selected, and Shift+Delete deletes the area only when it is all that is selected', () => {
      const { tool } = create();

      state.selection = new Set(['object:1', 'area:0']);
      tool.keydown(key('Delete'));
      tool.keydown(key('Delete', { shiftKey: true }));
      assert.deepStrictEqual(posted, []);

      state.selection = new Set(['object:1']);
      tool.keydown(key('Delete'));
      assert.deepStrictEqual(posted, []);

      state.selection = new Set(['area:0']);
      tool.keydown(key('Delete', { shiftKey: true }));
      assert.deepStrictEqual(posted, [{ kind: 'areaDelete', index: 0, label: 'Delete area Camp' }]);
    });

    test('cancelling a dragged point puts the points back and lets go of the pointer, as a pointercancel does', () => {
      for (const stop of ['cancel', 'pointercancel'] as const) {
        const { tool, handler, captured } = create();

        state.map = buildView();
        state.selection = new Set(['area:0']);
        handler.pointerdown?.(pointer(300, 100));
        handler.pointermove?.(pointer(400, 150));
        assert.deepStrictEqual(state.map.triggerAreas[0].points[1], [400, 150]);
        assert.strictEqual(captured.size, 1);

        if (stop === 'cancel') {
          assert.strictEqual(tool.cancel(), true);
        } else {
          handler.pointercancel?.(pointer(400, 150));
        }
        assert.deepStrictEqual(state.map.triggerAreas[0].points, PENTAGON, stop);
        assert.strictEqual(captured.size, 0, stop);
        assert.strictEqual(tool.isBusy(), false);
        assert.deepStrictEqual(posted, []);
      }
    });

    test('a finished area is selected through the page, so the selection is announced and synced', () => {
      const { tool, click } = create();

      click(600, 600);
      click(700, 600);
      click(700, 700);
      tool.keydown(key('Enter'));
      assert.strictEqual(posted[0].kind, 'areaAdd');
      assert.deepStrictEqual(selections, [new Set(['area:1'])]);
      assert.strictEqual(tool.isDrawing(), false);
    });
  });

  suite('the Waypoints tool', () => {
    const create = () => {
      const tool = createWaypointTool({
        options: { element: {} as HTMLElement, prefix: '', isLinkedToPrevious: false, startPlayer: undefined, clearStart: () => undefined, setStart: () => undefined },
        setSelection,
      });
      const { captured, viewport } = createViewport();
      const handler = tool.handlerFor(viewport);
      const click = (x: number, y: number, extra: Partial<PointerEvent> = {}) => {
        handler.pointerdown?.(pointer(x, y, extra));
        handler.pointerup?.(pointer(x, y, extra));
      };

      return { tool, handler, captured, click };
    };

    const addedIds = () =>
      posted.flatMap((edit) => (edit.kind === 'batch' ? edit.edits : [edit])).flatMap((edit) =>
        edit.kind === 'objectAdd' ? [edit.properties?.find((entry) => entry.key === 'waypointID')?.value.value] : [],
      );

    test('a second click before the map comes back with the first waypoint places nothing, so no id or name repeats', () => {
      const { click } = create();

      click(500, 500);
      click(510, 500, { shiftKey: true });
      assert.deepStrictEqual(addedIds(), [2]);

      state.map = { ...state.map, objects: [...state.map.objects, waypoint(2, 2, 500)] };
      settlePendingAdditions();
      click(520, 500);
      assert.deepStrictEqual(addedIds(), [2, 3]);
    });

    test('Delete removes only the selected waypoints, not the objects and areas Select left selected', () => {
      const { tool } = create();

      state.selection = new Set(['object:0', 'object:1', 'area:0']);
      assert.strictEqual(tool.keydown(key('Delete')), true);
      assert.deepStrictEqual(posted, [{ kind: 'objectDelete', index: 0, label: 'Delete object' }]);

      posted.length = 0;
      state.selection = new Set(['object:1', 'area:0']);
      tool.keydown(key('Delete'));
      assert.deepStrictEqual(posted, []);
      assert.strictEqual(notice.textContent, NO_WAYPOINT_SELECTED);
    });

    test('cancelling a link drag lets go of the pointer, as a pointercancel does', () => {
      for (const stop of ['cancel', 'pointercancel'] as const) {
        const { tool, handler, captured } = create();

        state.selection = new Set();
        handler.pointerdown?.(pointer(600, 890));
        handler.pointermove?.(pointer(700, 890));
        assert.ok(tool.picture.link, 'a link follows the pointer');
        assert.strictEqual(captured.size, 1);
        if (stop === 'cancel') {
          assert.strictEqual(tool.cancel(), true);
        } else {
          handler.pointercancel?.(pointer(200, 900));
        }
        assert.strictEqual(captured.size, 0, stop);
        assert.strictEqual(tool.isBusy(), false);
        assert.deepStrictEqual(tool.picture, {});
      }
    });
  });

  suite('the 3D overlays', () => {
    const attach = (getTool: () => 'areas' | 'select', tool: ReturnType<typeof createAreaTool>) => {
      const counts = { builds: 0, fills: 0, frames: 0, sceneDraws: 0 };
      let builtKey: string | undefined;
      let drawTransparent: ((frame: SceneFrame) => void) | undefined;
      const pass = {
        setPicture(key: string, build: () => unknown) {
          if (key === builtKey) {
            return false;
          }
          builtKey = key;
          build();
          counts.builds++;
          return true;
        },
        drawTransparent: () => undefined,
        dispose: () => undefined,
      } as unknown as OverlayPass;
      const scene = {
        gl: {},
        canvas: { after: () => undefined, clientWidth: 100, clientHeight: 100, classList: { toggle: () => undefined } },
        addPass: (added: { drawTransparent(frame: SceneFrame): void }) => {
          drawTransparent = (frame) => added.drawTransparent(frame);
          return () => undefined;
        },
        overlayGrid: getOverlayGrid(101, 101, 0, 10),
        getGroundPoint: (x: number, y: number) => [x, y, 0],
        getSurfaceHeight: () => 0,
        getPlayableArea: () => [0, 0, 1000, 1000],
        setGroundOverlay: () => counts.fills++,
        requestFrame: () => counts.frames++,
        requestDraw: () => counts.sceneDraws++,
        projectToClient: ([x, y]: number[]) => [x, y],
        pickGround: (x: number, y: number) => [x, y, 0],
        getView: () => ({ distance: 1000 }),
      };
      const overlays = createMapOverlays3d(
        {
          getTool,
          getAreaPicture: () => tool.picture,
          getWaypointPicture: () => ({}),
          getSelectHover: () => ({ area: undefined, object: undefined }),
          getAreaNameMode: () => 'selected',
        },
        () => pass,
      );

      overlays.attach(scene as unknown as TerrainScene);

      const frame = () => drawTransparent?.({ isMirror: false, viewProjection: new Float32Array(16), eye: [0, 0, 0] } as unknown as SceneFrame);

      return { counts, overlays, frame };
    };

    const createTool = () => createAreaTool({ options: { element: {} as HTMLElement, prefix: '', isSnapping: () => false }, setSelection, onDrawingChanged: () => undefined });

    test("a tool's hover draws again without building the lines or the fill again, and never redraws the water's mirrors", () => {
      const tool = createTool();
      const { counts, overlays, frame } = attach(() => 'areas', tool);

      state.selection = new Set(['area:0']);
      overlays.invalidate();
      frame();

      const built = { ...counts };
      const handler = tool.handlerFor(overlays.viewport!);

      for (const [x, y] of [[300, 100], [200, 100], [600, 600]]) {
        handler.pointermove?.(pointer(x, y));
        frame();
      }
      assert.strictEqual(counts.builds, built.builds);
      assert.strictEqual(counts.fills, built.fills);
      assert.ok(counts.frames > built.frames);
      assert.strictEqual(counts.sceneDraws, 0);
    });

    test('a dragged point builds the lines and the fill again each step', () => {
      const tool = createTool();
      const { counts, overlays, frame } = attach(() => 'areas', tool);

      state.selection = new Set(['area:0']);
      frame();

      const built = { ...counts };
      const handler = tool.handlerFor(overlays.viewport!);

      handler.pointerdown?.(pointer(300, 100));
      handler.pointermove?.(pointer(320, 120));
      frame();
      handler.pointermove?.(pointer(340, 140));
      frame();
      assert.strictEqual(counts.builds, built.builds + 2);
      assert.strictEqual(counts.fills, built.fills + 2);
    });
  });
});
