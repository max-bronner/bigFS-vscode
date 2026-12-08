import { showNotice } from '../shared/noticeBar';
import type { WaypointOptions } from './editToolOptions';
import { isPastClickSlop } from './mapDrag';
import { isWaypoint } from './mapModel';
import { getLastSelected, parseThingId, toObjectId } from './mapSelection';
import type { MapThingId } from './mapSelection';
import { deleteSelectedWhere, sendAdditions, sendBatch } from './objectEdits';
import { state } from './state';
import { announce } from './statusRegion';
import type { ToolHandler } from './toolRouter';
import { pickWaypoint, readPickSource } from './toolViewport';
import type { ToolViewport } from './toolViewport';
import { buildAddWaypoint, buildLinkToggle, getNextWaypointId, getStartName, pickWaypointName } from './waypointEdits';
import { formatOutsideNotice } from './areaEdits';
import { l10n } from '../../core/l10n';

export interface WaypointToolPicture {
  link?: { from: number; to: [number, number]; target: number | undefined };
  hovered?: number;
}

export interface WaypointToolHost {
  options: WaypointOptions;
  setSelection(selection: Set<MapThingId>): void;
}

export interface WaypointTool {
  handlerFor(viewport: ToolViewport): ToolHandler;
  readonly picture: WaypointToolPicture;
  cancel(): boolean;
  isBusy(): boolean;
  keydown(event: KeyboardEvent): boolean;
}

type Press = { x: number; y: number; id: number; moved: boolean; viewport: ToolViewport } & (
  | { kind: 'ground' }
  | { kind: 'link'; from: number }
);

export const NO_WAYPOINT_SELECTED = l10n.t('Click a waypoint first');

const release = (press: Press) => {
  if (press.viewport.element.hasPointerCapture?.(press.id)) {
    press.viewport.element.releasePointerCapture(press.id);
  }
};

const isSelectedWaypoint = (id: MapThingId): boolean => {
  const thing = parseThingId(id);
  const object = thing?.kind === 'object' ? state.map.objects[thing.index] : undefined;

  return !!object && isWaypoint(object);
};

export const createWaypointTool = (host: WaypointToolHost): WaypointTool => {
  let press: Press | undefined;
  let picture: WaypointToolPicture = {};

  const place = (viewport: ToolViewport, clientX: number, clientY: number, isChained: boolean) => {
    if (state.pendingSelection) {
      return;
    }

    const ground = viewport.toWorld(clientX, clientY);

    if (!ground) {
      showNotice(formatOutsideNotice(viewport.extent));
      return;
    }

    const player = host.options.startPlayer;
    const id = getNextWaypointId(state.map.objects);
    const name = player ? getStartName(player) : pickWaypointName(state.map.objects, host.options.prefix, id);
    const last = getLastSelected(state.selection, 'object');
    const linkFrom = isChained && last !== undefined && state.map.objects[last] && isWaypoint(state.map.objects[last]) ? last : undefined;
    const batch = buildAddWaypoint(state.map, { x: ground[0], y: ground[1], name, linkFrom });

    if ('refusal' in batch) {
      showNotice(batch.refusal);
      announce(batch.refusal);
      return;
    }
    if (player) {
      host.options.clearStart();
    }
    sendAdditions(batch, 1);
    announce(batch.label);
  };

  const tool: WaypointTool = {
    get picture() {
      return picture;
    },
    handlerFor(viewport) {
      const setPicture = (next: WaypointToolPicture) => {
        if (JSON.stringify(next) !== JSON.stringify(picture)) {
          picture = next;
          viewport.redraw();
        }
      };

      return {
        claimsPointer: (event) => event.button === 0 && !event.altKey,
        pointerdown(event) {
          if (event.button !== 0 || event.altKey) {
            return;
          }
          viewport.element.setPointerCapture?.(event.pointerId);

          const base = { x: event.clientX, y: event.clientY, id: event.pointerId, moved: false, viewport };
          const hit = pickWaypoint(viewport, readPickSource(), event.clientX, event.clientY);

          press = hit === undefined ? { ...base, kind: 'ground' } : { ...base, kind: 'link', from: hit };
        },
        pointermove(event) {
          if (!press) {
            const hovered = pickWaypoint(viewport, readPickSource(), event.clientX, event.clientY);

            viewport.element.classList.toggle('over-handle', hovered !== undefined);
            setPicture(hovered === undefined ? {} : { hovered });
            return;
          }
          if (event.pointerId !== press.id) {
            return;
          }
          press.moved ||= isPastClickSlop([press.x, press.y], [event.clientX, event.clientY]);
          if (press.kind === 'link' && press.moved) {
            const target = pickWaypoint(viewport, readPickSource(), event.clientX, event.clientY);
            const to = viewport.toWorld(event.clientX, event.clientY);

            if (to) {
              setPicture({ link: { from: press.from, to, target: target === press.from ? undefined : target } });
            }
          }
        },
        pointerleave() {
          if (!press) {
            setPicture({});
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
          setPicture({});
          if (done.kind === 'ground') {
            if (!done.moved) {
              place(viewport, event.clientX, event.clientY, event.shiftKey || host.options.isLinkedToPrevious);
            }
            return;
          }
          if (!done.moved) {
            host.setSelection(new Set([toObjectId(done.from)]));
            return;
          }

          const target = pickWaypoint(viewport, readPickSource(), event.clientX, event.clientY);
          const batch = target === undefined ? undefined : buildLinkToggle(state.map.objects, state.map.waypointLinks, done.from, target);

          if (batch) {
            sendBatch(batch);
            announce(batch.label);
          }
        },
      };
    },
    cancel() {
      const current = press;

      if (!current) {
        return false;
      }
      release(current);
      press = undefined;
      picture = {};
      current.viewport.redraw();
      return true;
    },
    isBusy: () => !!press?.moved,
    keydown(event) {
      if (event.key !== 'Delete' || event.ctrlKey || event.metaKey || event.altKey) {
        return false;
      }
      if (!deleteSelectedWhere((id) => isSelectedWaypoint(id))) {
        showNotice(NO_WAYPOINT_SELECTED);
        announce(NO_WAYPOINT_SELECTED);
      }
      return true;
    },
  };

  return tool;
};
