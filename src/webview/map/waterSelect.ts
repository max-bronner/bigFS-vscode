import { showNotice } from '../shared/noticeBar';
import type { AreaPoint } from './areaEdits';
import { isPastClickSlop } from './mapDrag';
import { combineSelection, getCombine, listSelected, type MapThingId, type SelectionCombine } from './mapSelection';
import { READ_ONLY_NOTICE } from './messaging';
import { sendBatch } from './objectEdits';
import { getSelectKeyAction, buildKeyBatch } from './selectKeys';
import type { SelectOptions } from './selectOptions';
import { snapDelta, type LabelledEdits } from './selectionEdits';
import { state } from './state';
import { announce } from './statusRegion';
import type { ToolHandler } from './toolRouter';
import type { ToolViewport } from './toolViewport';
import {
  buildWaterMove,
  buildWaterReshape,
  CROSSING_LAKE,
  findWaterHandle,
  getHandledWater,
  getFollowedHeight,
  isSelfCrossing,
  listSelectedWater,
  toWaterId,
  TOO_FEW_WATER_POINTS,
  type WaterChange,
  type WaterHandle,
  type WaterThing,
} from './waterEdits';
import { findLakeAt, listWaterInBox } from './waterPick';
import { countShapePoints, dragShape, insertAfter, isSameWater, moveShape, readShape, removeAt, writeShape, type WaterShape } from './waterShapes';
import { pickWater, type WaterToolPicture } from './waterTool';
import { l10n } from '../../core/l10n';

export interface WaterSelectHost {
  setSelection(selection: Set<MapThingId>): void;
  options: SelectOptions;
  groundHeight(x: number, y: number): number | undefined;
  previewWater(): void;
  isActive(): boolean;
  isShown(): boolean;
  showHint(hint: string | undefined): void;
}

export interface WaterSelectView {
  viewport: ToolViewport;
  getTargetAt(clientX: number, clientY: number): WaterRival | undefined;
  isPlacing(): boolean;
}

export type WaterRival = 'model' | 'other';

export interface WaterSelect {
  wrap(handler: ToolHandler, view: WaterSelectView): ToolHandler;
  readonly picture: WaterToolPicture | undefined;
  readonly hovered: WaterThing | undefined;
  keydown(event: KeyboardEvent): boolean;
  cancel(): boolean;
  isBusy(): boolean;
}

type Press = { x: number; y: number; id: number; moved: boolean; view: WaterSelectView } & (
  | { kind: 'handle'; thing: WaterThing; handle: WaterHandle; origin: WaterShape; grabbed: AreaPoint | undefined; change: WaterChange }
  | { kind: 'body'; thing: WaterThing; combine: SelectionCombine; grabbed: AreaPoint | undefined; things: WaterThing[]; origins: WaterShape[] }
  | { kind: 'box'; combine: SelectionCombine }
);

export const WATER_SELECT_HINT =
  l10n.t('Drag to move · drag a point or a river\'s bank to reshape · click an edge\'s middle to add a point · Insert adds after the point clicked last · Delete removes it · Ctrl+arrows nudge');

const listNudged = (things: readonly WaterThing[], step: readonly [number, number]) =>
  things.flatMap((thing) => {
    const shape = readShape(thing);

    return shape ? [{ thing, shape: moveShape(shape, step) }] : [];
  });

export const createWaterSelect = (host: WaterSelectHost): WaterSelect => {
  let press: Press | undefined;
  let hovered: WaterThing | undefined;
  let hoveredHandle: WaterHandle | undefined;
  let active: { thing: WaterThing; at: number } | undefined;
  let lastViewport: ToolViewport | undefined;

  const getHandled = () => (host.isActive() && host.isShown() ? getHandledWater(state.selection, state.terrain) : undefined);
  const redraw = () => lastViewport?.redraw();
  const say = (text: string) => {
    showNotice(text);
    announce(text);
  };
  const putBack = (things: readonly WaterThing[], origins: readonly WaterShape[]) => {
    things.forEach((thing, at) => writeShape(thing, origins[at]));
    host.previewWater();
  };
  const sendReshape = (thing: WaterThing, shape: WaterShape, change: WaterChange, origin: WaterShape, viewport: ToolViewport) => {
    const batch = buildWaterReshape(state.terrain, thing, shape, change, viewport.extent);

    if ('refusal' in batch) {
      putBack([thing], [origin]);
      say(batch.refusal);
      return;
    }
    if (thing.target === 'lake' && shape.points && isSelfCrossing(shape.points)) {
      say(CROSSING_LAKE);
    }
    sendBatch(batch);
    announce(batch.label);
  };
  const sendMove = (moves: { thing: WaterThing; shape: WaterShape }[], origins: readonly WaterShape[], viewport: ToolViewport, extra?: LabelledEdits) => {
    const batch = buildWaterMove(
      state.terrain,
      moves.map(({ thing, shape }, at) => ({ thing, shape: shape.height === origins[at]?.height ? { ...shape, height: undefined } : shape })),
      viewport.extent,
    );

    if ('refusal' in batch) {
      putBack(
        moves.map(({ thing }) => thing),
        origins,
      );
      say(batch.refusal);
      return;
    }
    sendBatch(extra?.edits.length ? { edits: [...extra.edits, ...batch.edits], label: l10n.t('{0} and {1}', extra.label, batch.label.replace(/^Move /, '')) } : batch);
    announce(batch.label);
  };

  const followGround = (origin: WaterShape, moved: WaterShape): WaterShape => {
    const outline = (shape: WaterShape) => (shape.lines ? shape.lines.flatMap((line) => [line.a, line.b]) : (shape.points ?? []));

    return origin.height === undefined ? moved : { ...moved, height: getFollowedHeight(origin.height, outline(origin), outline(moved), host.groundHeight) };
  };

  const dragBody = (current: Extract<Press, { kind: 'body' }>, event: PointerEvent, viewport: ToolViewport) => {
    const ground = viewport.toWorld(event.clientX, event.clientY);

    if (!ground || !current.grabbed) {
      return;
    }

    let step: [number, number] = [ground[0] - current.grabbed[0], ground[1] - current.grabbed[1]];
    const anchorAt = current.things.findIndex((thing) => isSameWater(thing, current.thing));
    const anchor = current.origins[Math.max(anchorAt, 0)];
    const anchorPoint = anchor && (anchor.lines ? anchor.lines[0]?.a : anchor.points?.[0]);

    if (host.options.isSnapping(event.ctrlKey || event.metaKey) && anchorPoint) {
      step = snapDelta(anchorPoint, step, host.options.values.grid);
    }

    const isFollowing = host.options.values.followGround !== event.shiftKey;

    current.things.forEach((thing, at) => {
      const moved = moveShape(current.origins[at], step);

      writeShape(thing, isFollowing ? followGround(current.origins[at], moved) : moved);
    });
    host.previewWater();
  };

  const startBody = (current: Extract<Press, { kind: 'body' }>) => {
    const things = listSelectedWater(state.selection, state.terrain);

    current.things = things;
    current.origins = things.map((thing) => readShape(thing)!);
    host.showHint(l10n.t('Moving {0} · Shift flips Follow ground · Ctrl flips snapping · Esc cancels', things.length === 1 ? 'water' : l10n.t('{0} water things', things.length)));
  };

  const finishPress = () => {
    press = undefined;
    host.showHint(undefined);
  };

  const wrap = (inner: ToolHandler, view: WaterSelectView): ToolHandler => {
    const { viewport } = view;
    const release = (id: number) => {
      if (viewport.element.hasPointerCapture?.(id)) {
        viewport.element.releasePointerCapture(id);
      }
    };
    const findBody = (clientX: number, clientY: number): WaterThing | undefined => {
      const rival = view.getTargetAt(clientX, clientY);
      const edge = rival === 'other' ? undefined : pickWater(viewport, clientX, clientY);

      if (edge || rival) {
        return edge;
      }

      const ground = viewport.toWorld(clientX, clientY);

      return ground && findLakeAt(state.terrain, ground);
    };

    const hover = (event: PointerEvent): boolean => {
      if (!host.isShown()) {
        return false;
      }

      const handled = getHandled();
      const handle = handled && !state.readOnly ? findWaterHandle(state.terrain, handled, viewport.toClient, [event.clientX, event.clientY]) : undefined;
      const thing = handle || view.isPlacing() ? undefined : findBody(event.clientX, event.clientY);

      if (handle || thing) {
        viewport.element.classList.toggle('over-handle', true);
      } else if (hovered || hoveredHandle) {
        viewport.element.classList.toggle('over-handle', false);
      }
      if (JSON.stringify([handle, thing]) !== JSON.stringify([hoveredHandle, hovered])) {
        lastViewport = viewport;
        hoveredHandle = handle;
        hovered = thing;
        redraw();
      }
      return !!handle || !!thing;
    };

    return {
      ...inner,
      pointerdown(event) {
        if (event.button !== 0 || event.altKey || view.isPlacing() || !host.isShown()) {
          inner.pointerdown?.(event);
          return;
        }
        lastViewport = viewport;

        const base = { x: event.clientX, y: event.clientY, id: event.pointerId, moved: false, view };
        const handled = getHandled();
        const handle = handled && !state.readOnly ? findWaterHandle(state.terrain, handled, viewport.toClient, [event.clientX, event.clientY]) : undefined;
        const origin = handled && readShape(handled);

        if (handled && handle && origin) {
          viewport.element.setPointerCapture?.(event.pointerId);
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

        const combine = getCombine(event);
        const thing = findBody(event.clientX, event.clientY);

        if (!thing) {
          if (!view.getTargetAt(event.clientX, event.clientY)) {
            press = { ...base, kind: 'box', combine };
          }
          inner.pointerdown?.(event);
          return;
        }
        viewport.element.setPointerCapture?.(event.pointerId);

        const id = toWaterId(thing);

        if (combine !== 'replace' || !state.selection.has(id)) {
          if (!isSameWater(active?.thing, thing)) {
            active = undefined;
          }
          host.setSelection(combineSelection(state.selection, [id], combine));
        }
        if (!state.selection.has(id)) {
          release(event.pointerId);
          return;
        }
        press = { ...base, kind: 'body', thing, combine, grabbed: viewport.toWorld(event.clientX, event.clientY), things: [], origins: [] };
        redraw();
      },
      pointermove(event) {
        if (!press || press.view !== view || press.kind === 'box') {
          if (press?.kind === 'box' && event.pointerId === press.id) {
            press.moved ||= isPastClickSlop([press.x, press.y], [event.clientX, event.clientY]);
          }
          if (!press && hover(event)) {
            inner.pointerleave?.(event);
          } else {
            inner.pointermove?.(event);
          }
          return;
        }
        if (event.pointerId !== press.id) {
          return;
        }
        if (!press.moved && isPastClickSlop([press.x, press.y], [event.clientX, event.clientY])) {
          if (state.readOnly) {
            return;
          }
          press.moved = true;
          if (press.kind === 'body') {
            startBody(press);
          } else if (press.handle.kind === 'midpoint') {
            const at = press.handle.at + 1;

            press.origin = insertAfter(press.origin, press.handle.at);
            press.handle = { kind: 'vertex', at };
            active = { thing: press.thing, at };
          }
        }
        if (!press.moved) {
          return;
        }
        if (press.kind === 'body') {
          dragBody(press, event, viewport);
        } else {
          const ground = viewport.toWorld(event.clientX, event.clientY);

          if (ground) {
            writeShape(press.thing, dragShape(press.origin, press.handle, ground, press.grabbed));
            host.previewWater();
          }
        }
        redraw();
      },
      pointerleave(event) {
        inner.pointerleave?.(event);
        if (!press && (hovered || hoveredHandle)) {
          hovered = undefined;
          hoveredHandle = undefined;
          redraw();
        }
      },
      pointercancel(event) {
        if (press && press.kind !== 'box') {
          tool.cancel();
          return;
        }
        press = undefined;
        inner.pointercancel?.(event);
      },
      pointerup(event) {
        const done = press;

        if (!done || done.view !== view || done.kind === 'box') {
          inner.pointerup?.(event);
          if (done?.kind === 'box' && event.pointerId === done.id) {
            press = undefined;
            if (done.moved && !view.isPlacing()) {
              const box = [Math.min(done.x, event.clientX), Math.min(done.y, event.clientY), Math.max(done.x, event.clientX), Math.max(done.y, event.clientY)] as const;
              const things = listWaterInBox(state.terrain, viewport.toClient, box);

              if (things.length) {
                host.setSelection(combineSelection(state.selection, things, done.combine === 'replace' ? 'add' : done.combine));
              }
            }
          }
          return;
        }
        if (event.pointerId !== done.id) {
          return;
        }
        release(event.pointerId);
        finishPress();
        if (done.kind === 'body') {
          if (!done.moved) {
            if (done.combine === 'replace' && state.selection.size > 1) {
              host.setSelection(new Set([toWaterId(done.thing)]));
            }
            return;
          }
          sendMove(
            done.things.map((thing) => ({ thing, shape: readShape(thing)! })),
            done.origins,
            viewport,
          );
          redraw();
          return;
        }
        if (done.handle.kind === 'midpoint' && !done.moved) {
          const shape = insertAfter(done.origin, done.handle.at);

          active = { thing: done.thing, at: done.handle.at + 1 };
          writeShape(done.thing, shape);
          host.previewWater();
          sendReshape(done.thing, shape, 'addPoint', done.origin, viewport);
          redraw();
          return;
        }
        if (!done.moved) {
          return;
        }

        const moved = readShape(done.thing);

        if (moved) {
          sendReshape(done.thing, moved, done.change, done.origin, viewport);
        }
        redraw();
      },
    };

  };

  const editActivePoint = (isInsert: boolean): boolean => {
    const handled = getHandled();
    const origin = handled && readShape(handled);

    if (!handled || !origin || !active || !isSameWater(active.thing, handled) || !lastViewport) {
      return false;
    }
    if (state.readOnly) {
      say(READ_ONLY_NOTICE);
      return true;
    }
    if (isInsert) {
      const shape = insertAfter(origin, active.at);

      if (shape === origin) {
        say(l10n.t('A river has no cross-section after its last'));
        return true;
      }
      active = { thing: handled, at: active.at + 1 };
      writeShape(handled, shape);
      host.previewWater();
      sendReshape(handled, shape, 'addPoint', origin, lastViewport);
      redraw();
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
    sendReshape(handled, shape, 'removePoint', origin, lastViewport);
    redraw();
    return true;
  };

  const nudge = (delta: [number, number]): boolean => {
    const things = listSelectedWater(state.selection, state.terrain);

    if (!things.length || !lastViewport) {
      return false;
    }
    if (state.readOnly) {
      say(READ_ONLY_NOTICE);
      return true;
    }

    const objects = listSelected(state.selection, 'object').filter((index) => state.map.objects[index]);
    const objectBatch = objects.length ? buildKeyBatch({ kind: 'nudge', delta }, state.map.objects, objects) : undefined;

    sendMove(
      listNudged(things, delta),
      things.map((thing) => readShape(thing)!),
      lastViewport,
      objectBatch && !('count' in objectBatch) ? objectBatch : undefined,
    );
    return true;
  };

  const tool: WaterSelect = {
    wrap,
    get picture() {
      const handled = getHandled();

      return handled
        ? {
            subTool: 'lake' as const,
            handled,
            activePoint: active && isSameWater(active.thing, handled) ? active.at : undefined,
            hoveredHandle,
          }
        : undefined;
    },
    get hovered() {
      return host.isActive() && host.isShown() ? hovered : undefined;
    },
    keydown(event) {
      if (!host.isActive() || !host.isShown() || tool.isBusy() || event.altKey) {
        return false;
      }
      if (!event.ctrlKey && !event.metaKey && (event.key === 'Insert' || event.key === 'Delete')) {
        return editActivePoint(event.key === 'Insert');
      }

      const action = getSelectKeyAction(event);

      return action?.kind === 'nudge' ? nudge(action.delta) : false;
    },
    cancel() {
      const current = press;

      if (!current || current.kind === 'box') {
        return false;
      }
      press = undefined;
      if (current.view.viewport.element.hasPointerCapture?.(current.id)) {
        current.view.viewport.element.releasePointerCapture(current.id);
      }
      host.showHint(undefined);
      if (current.moved) {
        if (current.kind === 'body') {
          putBack(current.things, current.origins);
        } else {
          putBack([current.thing], [current.origin]);
        }
      }
      redraw();
      return true;
    },
    isBusy: () => !!press && press.kind !== 'box' && press.moved,
  };

  return tool;
};

