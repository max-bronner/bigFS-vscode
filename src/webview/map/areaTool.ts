import { showNotice } from '../shared/noticeBar';
import {
  buildAreaAdd,
  VERTEX_PICK_PIXELS,
  buildAreaChange,
  findHandle,
  formatOutsideNotice,
  getHandledArea,
  insertAreaPoint,
  isOnMap,
  listMidpoints,
  moveArea,
  moveAreaPoint,
  pickAreaName,
  removeAreaPoint,
  snapAreaPoint,
} from './areaEdits';
import type { AreaChange, AreaHandle, AreaPoint } from './areaEdits';
import { AREA_SNAP_GRID } from './editToolOptions';
import type { AreaOptions } from './editToolOptions';
import { isPastClickSlop } from './mapDrag';
import { toAreaId } from './mapSelection';
import type { MapThingId } from './mapSelection';
import { deleteSelectedWhere, sendBatch } from './objectEdits';
import { state } from './state';
import { announce } from './statusRegion';
import type { ToolHandler } from './toolRouter';
import { pickArea, readPickSource } from './toolViewport';
import type { ToolViewport } from './toolViewport';
import { l10n } from '../../core/l10n';

export const NO_POINT_ACTIVE = l10n.t('Click a point first');

export const FLASH_MS = 300;

export interface AreaToolPicture {
  draft?: AreaPoint[];
  cursor?: AreaPoint;
  handled?: number;
  activeVertex?: number;
  hoveredHandle?: AreaHandle;
  hoveredArea?: number;
  flash?: { points: AreaPoint[]; until: number };
}

export interface AreaToolHost {
  options: AreaOptions;
  setSelection(selection: Set<MapThingId>): void;
  onDrawingChanged(): void;
}

export interface AreaTool {
  handlerFor(viewport: ToolViewport): ToolHandler;
  readonly picture: AreaToolPicture;
  isDrawing(): boolean;
  finish(): void;
  cancel(): boolean;
  forgetActivePoint(): void;
  isBusy(): boolean;
  keydown(event: KeyboardEvent): boolean;
}

type Press = { x: number; y: number; id: number; moved: boolean; viewport: ToolViewport } & (
  | { kind: 'draw' }
  | { kind: 'select'; area: number | undefined }
  | { kind: 'vertex'; area: number; at: number; origin: AreaPoint[]; change: AreaChange }
  | { kind: 'midpoint'; area: number; edge: number; origin: AreaPoint[] }
  | { kind: 'move'; area: number; grabbed: AreaPoint; origin: AreaPoint[] }
);

interface ActivePoint {
  area: number;
  at: number;
  points: AreaPoint[];
}

const SAME_POINT_UNITS = 0.01;

const isSamePoints = (a: readonly AreaPoint[], b: readonly AreaPoint[]) =>
  a.length === b.length &&
  a.every(([x, y], index) => Math.abs(x - b[index][0]) <= SAME_POINT_UNITS && Math.abs(y - b[index][1]) <= SAME_POINT_UNITS);

const copyPoints = (points: readonly AreaPoint[]): AreaPoint[] => points.map(([x, y]): AreaPoint => [x, y]);

const release = (press: Press) => {
  if (press.viewport.element.hasPointerCapture?.(press.id)) {
    press.viewport.element.releasePointerCapture(press.id);
  }
};

export const createAreaTool = (host: AreaToolHost): AreaTool => {
  let press: Press | undefined;
  let draft: AreaPoint[] | undefined;
  let cursor: AreaPoint | undefined;
  let activeVertex: ActivePoint | undefined;
  let hoveredHandle: AreaHandle | undefined;
  let hoveredArea: number | undefined;
  let flash: AreaToolPicture['flash'];
  let lastViewport: ToolViewport | undefined;

  const getHandled = () => (draft ? undefined : getHandledArea(state.selection, state.map.triggerAreas.length, state.layers.areas));
  const activate = (area: number, at: number, points: readonly AreaPoint[]) => {
    activeVertex = { area, at, points: copyPoints(points) };
  };
  const getActive = (handled: number | undefined): number | undefined => {
    const area = handled === undefined ? undefined : state.map.triggerAreas[handled];

    if (!activeVertex || activeVertex.area !== handled || !area) {
      return undefined;
    }
    const isDragged = !!press && 'area' in press && press.area === handled && press.moved;

    return isDragged || isSamePoints(activeVertex.points, area.points) ? activeVertex.at : undefined;
  };
  const redraw = () => lastViewport?.redraw();
  const setPoints = (area: number, points: AreaPoint[]) => {
    const shown = state.map.triggerAreas[area];

    if (shown) {
      shown.points = points;
      lastViewport?.invalidate();
    }
  };

  const refuse = (refusal: string, area: number | undefined, origin: AreaPoint[] | undefined) => {
    if (area !== undefined && origin) {
      setPoints(area, origin);
      flash = { points: origin, until: performance.now() + FLASH_MS };
      setTimeout(redraw, FLASH_MS + 20);
    }
    showNotice(refusal);
    announce(refusal);
    redraw();
  };

  const snap = (point: AreaPoint, isCtrl: boolean) => snapAreaPoint(point, host.options.isSnapping(isCtrl) ? AREA_SNAP_GRID : undefined);

  const send = (area: number, points: AreaPoint[] | undefined, change: AreaChange, origin: AreaPoint[], viewport: ToolViewport) => {
    const batch = buildAreaChange(state.map.triggerAreas, area, points, change, viewport.extent);

    if ('refusal' in batch) {
      refuse(batch.refusal, area, origin);
      return;
    }
    sendBatch(batch);
    announce(batch.label);
  };

  const stopDrawing = () => {
    draft = undefined;
    cursor = undefined;
    host.onDrawingChanged();
  };

  const tool: AreaTool = {
    get picture() {
      const handled = getHandled();

      return {
        draft,
        cursor,
        handled,
        activeVertex: getActive(handled),
        hoveredHandle: handled === undefined ? undefined : hoveredHandle,
        hoveredArea,
        flash: flash && flash.until > performance.now() ? flash : undefined,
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

          if (draft) {
            press = { ...base, kind: 'draw' };
            return;
          }

          const handled = getHandled();
          const points = handled === undefined ? undefined : state.map.triggerAreas[handled].points;
          const handle = points ? findHandle(points, viewport.toClient, [event.clientX, event.clientY]) : undefined;

          if (handled !== undefined && points && handle) {
            const origin = copyPoints(points);

            if (handle.kind === 'vertex') {
              activate(handled, handle.at, origin);
              press = { ...base, kind: 'vertex', area: handled, at: handle.at, origin, change: 'movePoint' };
            } else if (handle.kind === 'midpoint') {
              press = { ...base, kind: 'midpoint', area: handled, edge: handle.at, origin };
            } else {
              const grabbed = viewport.toWorld(event.clientX, event.clientY);

              press = grabbed ? { ...base, kind: 'move', area: handled, grabbed, origin } : undefined;
            }
            redraw();
            return;
          }

          const area = pickArea(viewport, readPickSource(), event.clientX, event.clientY);

          press = area === undefined ? { ...base, kind: 'draw' } : { ...base, kind: 'select', area };
        },
        pointermove(event) {
          lastViewport = viewport;
          if (!press) {
            const handled = getHandled();
            const points = handled === undefined ? undefined : state.map.triggerAreas[handled].points;
            const handle = points ? findHandle(points, viewport.toClient, [event.clientX, event.clientY]) : undefined;
            const area = handle || draft ? undefined : pickArea(viewport, readPickSource(), event.clientX, event.clientY);
            const ground = draft ? viewport.toWorld(event.clientX, event.clientY) : undefined;

            viewport.element.classList.toggle('over-handle', !!handle || area !== undefined);
            if (JSON.stringify([handle, area, ground]) !== JSON.stringify([hoveredHandle, hoveredArea, cursor])) {
              hoveredHandle = handle;
              hoveredArea = area;
              cursor = ground ? snap(ground, event.ctrlKey || event.metaKey) : undefined;
              redraw();
            }
            return;
          }
          if (event.pointerId !== press.id) {
            return;
          }
          if (!press.moved && isPastClickSlop([press.x, press.y], [event.clientX, event.clientY])) {
            press.moved = true;
            if (press.kind === 'midpoint') {
              const { area, edge, origin } = press;
              const midpoint = listMidpoints(origin)[edge];

              setPoints(area, insertAreaPoint(origin, edge, midpoint));
              activate(area, edge + 1, origin);
              press = { ...press, kind: 'vertex', at: edge + 1, change: 'addPoint' };
            }
          }
          if (!press.moved) {
            return;
          }

          const ground = viewport.toWorld(event.clientX, event.clientY);

          if (!ground) {
            return;
          }
          if (press.kind === 'vertex') {
            const base = press.change === 'addPoint' ? insertAreaPoint(press.origin, press.at - 1, ground) : press.origin;

            setPoints(press.area, moveAreaPoint(base, press.at, snap(ground, event.ctrlKey || event.metaKey)));
            redraw();
          } else if (press.kind === 'move') {
            const isSnap = host.options.isSnapping(event.ctrlKey || event.metaKey);
            const delta = [ground[0] - press.grabbed[0], ground[1] - press.grabbed[1]].map((step) =>
              isSnap ? Math.round(step / AREA_SNAP_GRID) * AREA_SNAP_GRID : step,
            ) as [number, number];

            setPoints(press.area, moveArea(press.origin, delta));
            redraw();
          }
        },
        pointerleave() {
          if (!press && (hoveredHandle || hoveredArea !== undefined || cursor)) {
            hoveredHandle = undefined;
            hoveredArea = undefined;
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
            if (!done.moved) {
              addDraftPoint(viewport, event);
            }
            return;
          }
          if (done.kind === 'select') {
            if (!done.moved && done.area !== undefined) {
              host.setSelection(new Set([toAreaId(done.area)]));
            }
            return;
          }
          if (done.kind === 'midpoint') {
            const points = insertAreaPoint(done.origin, done.edge, listMidpoints(done.origin)[done.edge]);

            activate(done.area, done.edge + 1, points);
            setPoints(done.area, points);
            send(done.area, points, 'addPoint', done.origin, viewport);
            redraw();
            return;
          }
          if (!done.moved) {
            return;
          }
          const moved = state.map.triggerAreas[done.area]?.points;

          if (done.kind === 'vertex' && moved) {
            activate(done.area, done.at, moved);
          }
          send(done.area, moved, done.kind === 'move' ? 'move' : done.change, done.origin, viewport);
          redraw();
        },
      };
    },
    isDrawing: () => !!draft,
    finish() {
      if (!draft || !lastViewport) {
        return;
      }

      const name = pickAreaName(new Set(state.map.triggerAreas.map((area) => area.name)), host.options.prefix);
      const batch = buildAreaAdd(state.map, name, draft, lastViewport.extent);

      if ('refusal' in batch) {
        showNotice(batch.refusal);
        announce(batch.refusal);
        return;
      }
      sendBatch(batch);
      announce(batch.label);
      stopDrawing();
      host.setSelection(new Set([toAreaId(state.map.triggerAreas.length)]));
      redraw();
    },
    cancel() {
      const current = press;

      press = undefined;
      if (current) {
        release(current);
      }
      if (current && (current.kind === 'vertex' || current.kind === 'move') && current.moved) {
        setPoints(current.area, current.origin);
        redraw();
        return true;
      }
      if (draft) {
        stopDrawing();
        redraw();
        return true;
      }
      return !!current;
    },
    forgetActivePoint() {
      activeVertex = undefined;
    },
    isBusy: () => !!draft || !!press?.moved,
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
      if (event.key !== 'Delete' || draft) {
        return false;
      }

      const handled = getHandled();
      const at = getActive(handled);

      if (event.shiftKey) {
        if (handled !== undefined && state.selection.size === 1) {
          deleteSelectedWhere((id) => id === toAreaId(handled));
        }
        return true;
      }
      if (handled === undefined || at === undefined || !lastViewport) {
        showNotice(NO_POINT_ACTIVE);
        announce(NO_POINT_ACTIVE);
        return true;
      }

      const origin = copyPoints(state.map.triggerAreas[handled].points);
      const points = removeAreaPoint(origin, at);

      if (points) {
        activate(handled, at % points.length, points);
        setPoints(handled, points);
      }
      send(handled, points, 'removePoint', origin, lastViewport);
      redraw();
      return true;
    },
  };

  const addDraftPoint = (viewport: ToolViewport, event: PointerEvent) => {
    const first = draft?.[0] && viewport.toClient(draft[0][0], draft[0][1]);

    if (draft && draft.length >= 3 && first && Math.hypot(first[0] - event.clientX, first[1] - event.clientY) <= VERTEX_PICK_PIXELS + 2) {
      tool.finish();
      return;
    }

    const ground = viewport.toWorld(event.clientX, event.clientY);
    const point = ground && snap(ground, event.ctrlKey || event.metaKey);

    if (!point || !isOnMap([point], viewport.extent)) {
      refuse(formatOutsideNotice(viewport.extent), undefined, undefined);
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
