import { pickEdges } from '../../game/terrain/edgePick';
import { subdividePolyline } from '../../game/terrain/drapedLines';
import { showNotice } from '../shared/noticeBar';
import { formatOutsideNotice, isOnMap } from './areaEdits';
import { isObjectPickable } from './hideLock';
import { isPastClickSlop } from './mapDrag';
import type { MapThingId } from './mapSelection';
import { listSelected } from './mapSelection';
import { sendBatch } from './objectEdits';
import {
  buildJointMove,
  buildRoadAdd,
  buildRoadDelete,
  findRoadEnd,
  listEndsAt,
  listRoadOf,
  listRoadSegments,
  type RoadLimits,
  type RoadPointXY,
  type RoadSegment,
} from './roadEdits';
import type { RoadToolOptions } from './roadToolOptions';
import { state } from './state';
import { announce } from './statusRegion';
import type { ToolHandler } from './toolRouter';
import { EDGE_PICK_PIXELS, type ToolViewport } from './toolViewport';
import { l10n } from '../../core/l10n';

export interface RoadToolPicture {
  segments: RoadSegment[];
  chain?: RoadPointXY[];
  cursor?: RoadPointXY;
  isSnapped: boolean;
  dragged?: { from: RoadPointXY; to: RoadPointXY };
  hovered?: number;
}

export interface RoadToolHost {
  options: RoadToolOptions;
  setSelection(selection: Set<MapThingId>): void;
  onDrawingChanged(): void;
  getLimits(): RoadLimits;
  previewRoads(): void;
}

export interface RoadTool {
  handlerFor(viewport: ToolViewport): ToolHandler;
  readonly picture: RoadToolPicture;
  isDrawing(): boolean;
  finish(): void;
  cancel(): boolean;
  isBusy(): boolean;
  keydown(event: KeyboardEvent): boolean;
}

type Press = { x: number; y: number; id: number; moved: boolean; viewport: ToolViewport } & (
  | { kind: 'lay' }
  | { kind: 'select'; segment: number }
  | { kind: 'joint'; from: RoadPointXY; ends: number[]; origins: RoadPointXY[] }
);

const listEditable = (): RoadSegment[] =>
  state.hideLock.hiddenKinds.has('roads') || state.hideLock.lockedKinds.has('roads')
    ? []
    : listRoadSegments(state.map.objects).filter(
        (segment) => isObjectPickable(state.hideLockIndex, segment.start) && isObjectPickable(state.hideLockIndex, segment.end),
      );

export const pickRoad = (viewport: ToolViewport, segments: readonly RoadSegment[], clientX: number, clientY: number): number | undefined =>
  pickEdges(
    [clientX, clientY],
    segments.map((segment) => ({
      id: segment.index,
      points: (viewport.view === '3d' ? subdividePolyline([segment.from, segment.to], false) : [segment.from, segment.to]).map(([x, y]) =>
        viewport.toClient(x, y),
      ),
    })),
    EDGE_PICK_PIXELS,
  )[0];

const placeEnds = (indexes: readonly number[], points: readonly RoadPointXY[]) => {
  indexes.forEach((index, at) => {
    state.map.objects[index] = { ...state.map.objects[index], x: points[at][0], y: points[at][1] };
  });
};

const DOUBLE_CLICK_PIXELS = 4;

export const createRoadTool = (host: RoadToolHost): RoadTool => {
  let press: Press | undefined;
  let chain: RoadPointXY[] | undefined;
  let cursor: RoadPointXY | undefined;
  let isSnapped = false;
  let hovered: number | undefined;
  let dragged: { from: RoadPointXY; to: RoadPointXY } | undefined;
  let lastViewport: ToolViewport | undefined;

  const options = host.options;
  const redraw = () => lastViewport?.redraw();
  const say = (text: string) => {
    showNotice(text);
    announce(text);
  };
  const stopLaying = () => {
    chain = undefined;
    cursor = undefined;
    isSnapped = false;
    host.onDrawingChanged();
  };
  const locate = (viewport: ToolViewport, clientX: number, clientY: number): { point: RoadPointXY | undefined; isSnapped: boolean } => {
    const chainEnds: RoadSegment[] = (chain ?? []).map((point, index) => ({
      index: -1 - index,
      start: -1,
      end: -1,
      template: '',
      from: point,
      to: point,
      corner: 'broad',
      caps: [false, false],
    }));
    const snapped = findRoadEnd([...listEditable(), ...chainEnds.slice(0, -1)], viewport.toClient, [clientX, clientY]);

    return snapped ? { point: snapped, isSnapped: true } : { point: viewport.toWorld(clientX, clientY), isSnapped: false };
  };
  const release = (current: Press) => {
    if (current.viewport.element.hasPointerCapture?.(current.id)) {
      current.viewport.element.releasePointerCapture(current.id);
    }
  };
  const lay = (viewport: ToolViewport, point: RoadPointXY | undefined, snapped: boolean) => {
    if (!point || !isOnMap([point], viewport.extent)) {
      say(formatOutsideNotice(viewport.extent));
      return;
    }

    const template = options.values.template;

    if (!template) {
      say(l10n.t('Pick a road type first'));
      return;
    }
    if (!chain) {
      chain = [point];
      host.onDrawingChanged();
      redraw();
      return;
    }

    const from = chain[chain.length - 1];
    const shownFrom = viewport.toClient(from[0], from[1]);
    const shownTo = viewport.toClient(point[0], point[1]);

    if (shownFrom && shownTo && Math.hypot(shownFrom[0] - shownTo[0], shownFrom[1] - shownTo[1]) <= DOUBLE_CLICK_PIXELS) {
      tool.finish();
      return;
    }

    const isFirst = chain.length === 1;
    const batch = buildRoadAdd(
      state.map.objects,
      {
        template,
        from,
        to: point,
        corner: options.values.corner,
        endCaps: [options.values.endCap && isFirst && listEndsAt(state.map.objects, from).length === 0, options.values.endCap && !snapped],
      },
      host.getLimits(),
    );

    if ('refusal' in batch) {
      say(batch.refusal);
      return;
    }
    sendBatch(batch);
    announce(batch.label);
    chain = [...chain, [Math.fround(point[0]), Math.fround(point[1])]];
    if (snapped) {
      stopLaying();
    }
    redraw();
  };

  const tool: RoadTool = {
    get picture() {
      return { segments: listEditable(), chain, cursor, isSnapped, dragged, hovered };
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

          if (chain) {
            press = { ...base, kind: 'lay' };
            return;
          }

          const segments = listEditable();
          const end = findRoadEnd(segments, viewport.toClient, [event.clientX, event.clientY]);

          if (end) {
            const ends = listEndsAt(state.map.objects, end).filter((index) => isObjectPickable(state.hideLockIndex, index));

            press = { ...base, kind: 'joint', from: end, ends, origins: ends.map(() => end) };
            return;
          }

          const segment = pickRoad(viewport, segments, event.clientX, event.clientY);

          press = segment === undefined ? { ...base, kind: 'lay' } : { ...base, kind: 'select', segment };
        },
        pointermove(event) {
          lastViewport = viewport;
          if (!press) {
            const located = locate(viewport, event.clientX, event.clientY);
            const segments = chain ? [] : listEditable();
            const end = chain ? undefined : findRoadEnd(segments, viewport.toClient, [event.clientX, event.clientY]);
            const segment = chain || end ? undefined : pickRoad(viewport, segments, event.clientX, event.clientY);

            viewport.element.classList.toggle('over-handle', !!end || segment !== undefined || located.isSnapped);
            if (JSON.stringify([located, segment]) !== JSON.stringify([{ point: cursor, isSnapped }, hovered])) {
              const isSnapChanged = isSnapped !== located.isSnapped;

              cursor = located.point;
              isSnapped = located.isSnapped;
              hovered = segment;
              if (isSnapChanged) {
                host.onDrawingChanged();
              }
              redraw();
            }
            return;
          }
          if (event.pointerId !== press.id) {
            return;
          }
          if (!press.moved && isPastClickSlop([press.x, press.y], [event.clientX, event.clientY])) {
            press.moved = true;
          }
          if (!press.moved || press.kind !== 'joint') {
            return;
          }

          const ground = viewport.toWorld(event.clientX, event.clientY);

          if (ground) {
            dragged = { from: press.from, to: ground };
            placeEnds(press.ends, press.ends.map(() => ground));
            host.previewRoads();
            redraw();
          }
        },
        pointerleave() {
          if (!press && (cursor || hovered !== undefined)) {
            cursor = undefined;
            hovered = undefined;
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
          if (done.kind === 'lay') {
            if (!done.moved) {
              const located = locate(viewport, event.clientX, event.clientY);

              lay(viewport, located.point, located.isSnapped);
            }
            return;
          }
          if (done.kind === 'select') {
            if (!done.moved) {
              const id: MapThingId = `road:${done.segment}`;
              const next = event.shiftKey ? new Set([...state.selection, id]) : new Set([id]);

              host.setSelection(next as Set<MapThingId>);
            }
            return;
          }
          if (!done.moved) {
            lay(viewport, done.from, true);
            return;
          }

          const to = dragged?.to;

          dragged = undefined;
          placeEnds(done.ends, done.origins);

          const batch = to && buildJointMove(state.map.objects, done.from, to);

          if (batch && to && isOnMap([to], viewport.extent)) {
            placeEnds(done.ends, done.ends.map(() => [Math.fround(to[0]), Math.fround(to[1])]));
            sendBatch(batch);
            announce(batch.label);
          } else if (to && !isOnMap([to], viewport.extent)) {
            say(formatOutsideNotice(viewport.extent));
          }
          host.previewRoads();
          redraw();
        },
      };
    },
    isDrawing: () => !!chain,
    finish() {
      if (chain) {
        stopLaying();
        redraw();
      }
    },
    cancel() {
      const current = press;

      press = undefined;
      if (current) {
        release(current);
      }
      if (current?.kind === 'joint' && current.moved) {
        dragged = undefined;
        placeEnds(current.ends, current.origins);
        host.previewRoads();
        redraw();
        return true;
      }
      if (chain) {
        stopLaying();
        redraw();
        return true;
      }
      return !!current;
    },
    isBusy: () => !!chain || !!press?.moved,
    keydown(event) {
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return false;
      }
      if (event.key === 'Enter' && chain) {
        tool.finish();
        return true;
      }
      if (event.key === 'Backspace' && chain && chain.length === 1) {
        stopLaying();
        redraw();
        return true;
      }
      if (event.key !== 'Delete' || chain) {
        return false;
      }

      const segments = listRoadSegments(state.map.objects);
      const editable = new Set(listEditable().map((segment) => segment.index));
      const chosen = listSelected(state.selection, 'road').filter((index) => editable.has(index));

      if (!chosen.length) {
        return false;
      }

      const indexes = event.shiftKey ? [...new Set(chosen.flatMap((index) => listRoadOf(segments, index)))].filter((index) => editable.has(index)) : chosen;
      const batch = buildRoadDelete(state.map.objects, segments, indexes, event.shiftKey);

      if (batch) {
        host.setSelection(new Set());
        sendBatch(batch);
        announce(batch.label);
      }
      return true;
    },
  };

  return tool;
};

export const ROAD_HINT =
  l10n.t('Click to start a road · click to add points · click a road\'s end to join it · drag an end to move the joint · Delete removes the selected segments, Shift+Delete their roads');

export const ROAD_LAYING_HINT = l10n.t('Click to add points · click a road\'s end to join it · Enter or double-click finishes · Esc stops');

export const getRoadHint = (picture: RoadToolPicture): string =>
  picture.chain ? (picture.isSnapped ? l10n.t('Join · {0}', ROAD_LAYING_HINT) : ROAD_LAYING_HINT) : ROAD_HINT;
