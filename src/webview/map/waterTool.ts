import { pickEdges } from '../../game/terrain/edgePick';
import type { MapRiverLine } from '../../formats/map/mapWater';
import { showNotice } from '../shared/noticeBar';
import { formatOutsideNotice, isOnMap, type AreaPoint } from './areaEdits';
import { isPastClickSlop } from './mapDrag';
import type { MapThingId } from './mapSelection';
import { sendBatch } from './objectEdits';
import { state } from './state';
import { announce } from './statusRegion';
import type { ToolHandler } from './toolRouter';
import { EDGE_PICK_PIXELS, listEdgePoints, type ToolViewport } from './toolViewport';
import {
  buildRiverLines,
  buildWaterAdd,
  buildWaterDelete,
  buildWaterReshape,
  CROSSING_LAKE,
  findWaterHandle,
  getHandledWater,
  getNewLakeHeight,
  isSelfCrossing,
  listWaterOutlines,
  TOO_FEW_WATER_POINTS,
  toWaterId,
  WATER_HANDLE_PIXELS,
  type WaterChange,
  type WaterHandle,
  type WaterThing,
} from './waterEdits';
import type { WaterSubTool, WaterToolOptions } from './waterToolOptions';
import { countShapePoints, dragShape, insertAfter, isSameWater, readShape, removeAt, writeShape, type WaterShape } from './waterShapes';
import { l10n } from '../../core/l10n';

export interface WaterToolPicture {
  subTool: WaterSubTool;
  draft?: AreaPoint[];
  cursor?: AreaPoint;
  draftLines?: MapRiverLine[];
  handled?: WaterThing;
  activePoint?: number;
  hoveredHandle?: WaterHandle;
  hovered?: WaterThing;
}

export interface WaterToolHost {
  options: WaterToolOptions;
  setSelection(selection: Set<MapThingId>): void;
  onDrawingChanged(): void;
  groundHeight(x: number, y: number): number | undefined;
  previewWater(): void;
}

export interface WaterTool {
  handlerFor(viewport: ToolViewport): ToolHandler;
  readonly picture: WaterToolPicture;
  isDrawing(): boolean;
  finish(): void;
  cancel(): boolean;
  isBusy(): boolean;
  keydown(event: KeyboardEvent): boolean;
  cycleSubTool(): void;
}

type Press = { x: number; y: number; id: number; moved: boolean; viewport: ToolViewport } & (
  | { kind: 'draw' }
  | { kind: 'select'; thing: WaterThing | undefined }
  | { kind: 'handle'; thing: WaterThing; handle: WaterHandle; origin: WaterShape; grabbed: AreaPoint | undefined; change: WaterChange }
);

const release = (press: Press) => {
  if (press.viewport.element.hasPointerCapture?.(press.id)) {
    press.viewport.element.releasePointerCapture(press.id);
  }
};

export const pickWater = (viewport: ToolViewport, clientX: number, clientY: number): WaterThing | undefined => {
  const outlines = listWaterOutlines(state.terrain);
  const hit = pickEdges(
    [clientX, clientY],
    outlines.map(({ points, isClosed }, id) => ({
      id,
      points: (isClosed ? listEdgePoints(viewport, points) : points).map(([x, y]) => viewport.toClient(x, y)),
    })),
    EDGE_PICK_PIXELS,
  )[0];

  return hit === undefined ? undefined : outlines[hit].thing;
};

export const createWaterTool = (host: WaterToolHost): WaterTool => {
  let press: Press | undefined;
  let draft: AreaPoint[] | undefined;
  let cursor: AreaPoint | undefined;
  let active: { thing: WaterThing; at: number } | undefined;
  let hoveredHandle: WaterHandle | undefined;
  let hovered: WaterThing | undefined;
  let lastViewport: ToolViewport | undefined;

  const options = host.options;
  const getHandled = () => (draft ? undefined : getHandledWater(state.selection, state.terrain));
  const redraw = () => lastViewport?.redraw();
  const say = (text: string) => {
    showNotice(text);
    announce(text);
  };
  const refuse = (refusal: string, thing?: WaterThing, origin?: WaterShape) => {
    if (thing && origin) {
      writeShape(thing, origin);
      host.previewWater();
    }
    say(refusal);
    redraw();
  };
  const stopDrawing = () => {
    draft = undefined;
    cursor = undefined;
    host.onDrawingChanged();
  };
  const getHeightAt = (point: AreaPoint) => options.values.height ?? Math.max(0, Math.round(host.groundHeight(point[0], point[1]) ?? 0));
  const getDraftLines = (points: readonly AreaPoint[]) => buildRiverLines(points, points.map(() => options.values.riverWidth));
  const send = (thing: WaterThing, shape: WaterShape, change: WaterChange, origin: WaterShape, viewport: ToolViewport) => {
    const batch = buildWaterReshape(state.terrain, thing, shape, change, viewport.extent);

    if ('refusal' in batch) {
      refuse(batch.refusal, thing, origin);
      return;
    }
    if (thing.target === 'lake' && shape.points && isSelfCrossing(shape.points)) {
      say(CROSSING_LAKE);
    }
    sendBatch(batch);
    announce(batch.label);
  };

  const pickHeight = (viewport: ToolViewport, event: PointerEvent) => {
    const ground = viewport.toWorld(event.clientX, event.clientY);
    const height = ground && host.groundHeight(ground[0], ground[1]);

    options.values.isPicking = false;
    if (height !== undefined && height !== null) {
      options.values.height = Math.max(0, Math.round(height));
      announce(l10n.t('Water height {0}', options.values.height));
    }
    options.refresh();
  };

  const tool: WaterTool = {
    get picture() {
      const handled = getHandled();

      return {
        subTool: options.values.subTool,
        draft,
        cursor,
        draftLines: draft && options.values.subTool === 'river' ? getDraftLines(cursor ? [...draft, cursor] : draft) : undefined,
        handled,
        activePoint: handled && active && isSameWater(active.thing, handled) ? active.at : undefined,
        hoveredHandle: handled ? hoveredHandle : undefined,
        hovered,
      };
    },
    handlerFor(viewport) {
      return {
        claimsPointer: (event) => event.button === 0 && !event.altKey,
        pointerdown(event) {
          if (event.button !== 0 || event.altKey) {
            return;
          }
          lastViewport = viewport;
          viewport.element.setPointerCapture?.(event.pointerId);

          const base = { x: event.clientX, y: event.clientY, id: event.pointerId, moved: false, viewport };

          if (draft || options.values.isPicking) {
            press = { ...base, kind: 'draw' };
            return;
          }

          const handled = getHandled();
          const handle = handled && findWaterHandle(state.terrain, handled, viewport.toClient, [event.clientX, event.clientY]);
          const origin = handled && readShape(handled);

          if (handled && handle && origin) {
            if (handle.kind === 'vertex' || handle.kind === 'bank') {
              active = { thing: handled, at: handle.at };
            }
            press = {
              ...base,
              kind: 'handle',
              thing: handled,
              handle,
              origin,
              grabbed: viewport.toWorld(event.clientX, event.clientY),
              change: handle.kind === 'centre' ? 'move' : handle.kind === 'bank' ? 'width' : handle.kind === 'midpoint' ? 'addPoint' : 'movePoint',
            };
            redraw();
            return;
          }

          const thing = pickWater(viewport, event.clientX, event.clientY);

          press = thing ? { ...base, kind: 'select', thing } : { ...base, kind: 'draw' };
        },
        pointermove(event) {
          lastViewport = viewport;
          if (!press) {
            const handled = getHandled();
            const handle = handled && findWaterHandle(state.terrain, handled, viewport.toClient, [event.clientX, event.clientY]);
            const thing = handle || draft ? undefined : pickWater(viewport, event.clientX, event.clientY);
            const ground = draft ? viewport.toWorld(event.clientX, event.clientY) : undefined;

            viewport.element.classList.toggle('over-handle', !!handle || !!thing);
            if (JSON.stringify([handle, thing, ground]) !== JSON.stringify([hoveredHandle, hovered, cursor])) {
              hoveredHandle = handle;
              hovered = thing;
              cursor = ground;
              redraw();
            }
            return;
          }
          if (event.pointerId !== press.id) {
            return;
          }
          if (!press.moved && isPastClickSlop([press.x, press.y], [event.clientX, event.clientY])) {
            press.moved = true;
            if (press.kind === 'handle' && press.handle.kind === 'midpoint') {
              const at = press.handle.at + 1;

              press.origin = insertAfter(press.origin, press.handle.at);
              press.handle = { kind: 'vertex', at };
              active = { thing: press.thing, at };
            }
          }
          if (!press.moved || press.kind !== 'handle') {
            return;
          }

          const ground = viewport.toWorld(event.clientX, event.clientY);

          if (ground) {
            writeShape(press.thing, dragShape(press.origin, press.handle, ground, press.grabbed));
            host.previewWater();
            redraw();
          }
        },
        pointerleave() {
          if (!press && (hoveredHandle || hovered || cursor)) {
            hoveredHandle = undefined;
            hovered = undefined;
            cursor = undefined;
            redraw();
          }
        },
        pointercancel() {
          tool.cancel();
        },
        pointerup(event) {
          const done = press;

          if (viewport.element.hasPointerCapture?.(event.pointerId)) {
            viewport.element.releasePointerCapture(event.pointerId);
          }
          if (!done || event.pointerId !== done.id) {
            return;
          }
          press = undefined;
          if (done.kind === 'draw') {
            if (done.moved) {
              return;
            }
            if (options.values.isPicking) {
              pickHeight(viewport, event);
              return;
            }
            addDraftPoint(viewport, event);
            return;
          }
          if (done.kind === 'select') {
            if (!done.moved && done.thing) {
              active = undefined;
              host.setSelection(new Set([toWaterId(done.thing)]));
            }
            return;
          }
          if (done.handle.kind === 'midpoint') {
            const shape = insertAfter(done.origin, done.handle.at);

            active = { thing: done.thing, at: done.handle.at + 1 };
            writeShape(done.thing, shape);
            send(done.thing, shape, 'addPoint', done.origin, viewport);
            host.previewWater();
            redraw();
            return;
          }
          if (!done.moved) {
            return;
          }

          const moved = readShape(done.thing);

          if (moved) {
            send(done.thing, moved, done.change, done.origin, viewport);
          }
          redraw();
        },
      };
    },
    isDrawing: () => !!draft,
    finish() {
      const viewport = lastViewport;
      const points = draft;

      if (!points || !viewport) {
        return;
      }

      const target = options.values.subTool === 'waves' ? 'wave' : options.values.subTool;
      const height = target === 'lake' ? (options.values.height ?? getNewLakeHeight(points, host.groundHeight)) : getHeightAt(points[0]);
      const { wave } = options.values;
      const batch =
        target === 'lake'
          ? buildWaterAdd(state.terrain, 'lake', { points, height }, viewport.extent)
          : target === 'river'
            ? buildWaterAdd(state.terrain, 'river', { lines: getDraftLines(points), height }, viewport.extent)
            : buildWaterAdd(state.terrain, 'wave', { points, waveTexture: wave.waveTexture, settings: { ...wave.settings }, pcaWave: wave.enablePcaWave ? 1 : 0 }, viewport.extent);

      if ('refusal' in batch) {
        say(batch.refusal);
        return;
      }
      if (target === 'lake' && isSelfCrossing(points)) {
        say(CROSSING_LAKE);
      }
      sendBatch(batch);
      announce(batch.label);
      stopDrawing();

      const count = target === 'lake' ? state.terrain?.water.length : target === 'river' ? state.terrain?.rivers.length : state.terrain?.waves.length;

      host.setSelection(new Set([toWaterId({ target, index: count ?? 0 })]));
      redraw();
    },
    cancel() {
      const current = press;

      press = undefined;
      if (current) {
        release(current);
      }
      if (current?.kind === 'handle' && current.moved) {
        writeShape(current.thing, current.origin);
        host.previewWater();
        redraw();
        return true;
      }
      if (options.values.isPicking) {
        options.values.isPicking = false;
        options.refresh();
        return true;
      }
      if (draft) {
        stopDrawing();
        redraw();
        return true;
      }
      return !!current;
    },
    isBusy: () => !!draft || !!press?.moved,
    cycleSubTool() {
      const order: WaterSubTool[] = ['lake', 'river', 'waves'];

      tool.cancel();
      options.values.subTool = order[(order.indexOf(options.values.subTool) + 1) % order.length];
      options.refresh();
      host.onDrawingChanged();
      announce(l10n.t('Water: {0}', options.values.subTool === 'waves' ? l10n.t('shore waves') : options.values.subTool));
    },
    keydown(event) {
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return false;
      }
      if (event.key === 'Enter' && draft) {
        tool.finish();
        return true;
      }
      if (event.key === 'Backspace' && draft) {
        draft = draft.slice(0, -1);
        if (!draft.length) {
          stopDrawing();
        }
        redraw();
        return true;
      }
      if ((event.key === 'i' || event.key === 'I') && options.values.subTool !== 'waves') {
        options.values.isPicking = !options.values.isPicking;
        options.refresh();
        return true;
      }
      if (event.key !== 'Delete' || draft) {
        return false;
      }

      const handled = getHandled();

      if (!handled) {
        return false;
      }
      if (event.shiftKey) {
        if (state.selection.size === 1) {
          state.selection.clear();
          sendBatch(buildWaterDelete(state.terrain, [handled]));
        }
        return true;
      }

      const origin = readShape(handled);

      if (!origin || !active || !isSameWater(active.thing, handled) || !lastViewport) {
        say(l10n.t('Click a point first'));
        return true;
      }

      const shape = removeAt(origin, active.at);
      const count = countShapePoints(shape);

      if (count < (handled.target === 'lake' ? 3 : 2)) {
        say(TOO_FEW_WATER_POINTS[handled.target]);
        return true;
      }
      active = { thing: handled, at: active.at % count };
      writeShape(handled, shape);
      host.previewWater();
      send(handled, shape, 'removePoint', origin, lastViewport);
      redraw();
      return true;
    },
  };

  const addDraftPoint = (viewport: ToolViewport, event: PointerEvent) => {
    const first = draft?.[0] && viewport.toClient(draft[0][0], draft[0][1]);

    if (
      draft &&
      draft.length >= 3 &&
      options.values.subTool === 'lake' &&
      first &&
      Math.hypot(first[0] - event.clientX, first[1] - event.clientY) <= WATER_HANDLE_PIXELS + 2
    ) {
      tool.finish();
      return;
    }

    const point = viewport.toWorld(event.clientX, event.clientY);

    if (!point || !isOnMap([point], viewport.extent)) {
      refuse(formatOutsideNotice(viewport.extent));
      return;
    }
    if (!draft) {
      draft = [];
      host.onDrawingChanged();
    }
    draft = [...draft, point];
    redraw();
  };

  return tool;
};

const DRAW_HINTS: Record<WaterSubTool, string> = {
  lake: l10n.t('Click to outline a lake · click the first point or press Enter to finish · its water sits just above the highest ground inside unless a height is set · I picks the height · Backspace removes the last · Esc cancels'),
  river: l10n.t('Click along the river from source to mouth · each click adds a cross-section · Enter finishes · Backspace removes the last · Esc cancels'),
  waves: l10n.t('Click along the shore · Enter finishes the wave line · Backspace removes the last · Esc cancels'),
};

export const WATER_EDIT_HINT =
  l10n.t('Drag a point to move it · drag a river\'s bank to widen it · click an edge\'s middle to add a point · Delete removes the point clicked last · Shift+Delete the whole');

export const WATER_PICK_HINT = l10n.t('Click the ground to take its height for the next lake or river · Esc cancels');

export const getWaterHint = (picture: WaterToolPicture, isPicking: boolean): string =>
  isPicking ? WATER_PICK_HINT : picture.handled && !picture.draft ? WATER_EDIT_HINT : DRAW_HINTS[picture.subTool];
