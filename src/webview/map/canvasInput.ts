import type { MapActions } from './actions';
import { canvas } from './elements';
import { draw, getArrows2d, getRing2d, project, unproject } from './draw';
import { pickGizmoArrow, type GizmoAxis } from './objectGizmo';
import { labelMovePoint, labelTurn } from './editLabels';
import { getClickSelection, isPastClickSlop, restoreDrag } from './mapDrag';
import { getWaypointId, isStart, isWaypoint, roundTo } from './mapModel';
import { isAreaPickable, isObjectPickable } from './hideLock';
import { CELL_SIZE } from '../../game/terrain/terrainChunk';
import { pickArea, readPickSource } from './toolViewport';
import type { ToolViewport } from './toolViewport';
import { combineSelection, getCombine, getLastSelected, listSelected, selectInBox, toAreaId, toObjectId } from './mapSelection';
import type { BoxCandidate } from './mapSelection';
import { sendEdit } from './messaging';
import { placeAt, setMode } from './modes';
import { deleteSelected, sendMoves, toggleLink } from './objectEdits';
import { createMapKeyHandler, isMapFocused, isTyping } from './mapKeys';
import type { ObjectView } from './protocol';
import { state } from './state';
import type { MapDrag } from './state';
import type { ToolHandler, ToolRouter } from './toolRouter';
import type { SelectOptions } from './selectOptions';
import { get2dSelectKeyAction } from './selectKeys';
import { TURN_SNAP, listMovable, snapDelta, snapToGrid, snapTurn, toObjectEdits, turnObjects } from './selectionEdits';
import { buildGroundRing, getAngleAbout, getPolylineDistance, wrapTurn } from './selectionShapes';
import { runSelectKey, sendBatch } from './objectEdits';
import { applyAxisKey, constrainDelta, describeAxis, getEffectiveAxis, type AxisKey } from './moveAxis';
import { l10n } from '../../core/l10n';

const RING_PICK_PIXELS = 7;

let options: SelectOptions | undefined;

let showDragHint: (hint: string | undefined) => void = () => {};

const isSnapping = (event: MouseEvent) => !!options?.isSnapping(event.ctrlKey || event.metaKey);

const isOnRing2d = (at: [number, number]): boolean => {
  const ring = getRing2d();

  return !!ring && getPolylineDistance(at, buildGroundRing(ring.centre, ring.radius, () => 0).map(([x, y]) => project(x, y))) <= RING_PICK_PIXELS;
};

const pickArrow2d = (at: [number, number]): GizmoAxis | undefined => pickGizmoArrow(at, getArrows2d(), ([x, y]) => project(x, y));

const hoverHandle = (at: [number, number]) => {
  const hot = pickArrow2d(at) ?? (isOnRing2d(at) ? 'ring' : undefined);

  canvas.classList.toggle('over-handle', !!hot);
  if (hot !== state.hotHandle) {
    state.hotHandle = hot;
    draw();
  }
};

const startArrowDrag = (at: [number, number]): boolean => {
  const axis = pickArrow2d(at);
  const movable = axis ? listMovable(state.map.objects, listSelected(state.selection, 'object')) : [];
  const last = getLastSelected(state.selection, 'object');

  if (!axis || !movable.length) {
    return false;
  }

  const indexes = last !== undefined && movable.includes(last) ? [last, ...movable.filter((index) => index !== last)] : movable;

  state.drag = {
    kind: 'objects',
    indexes,
    from: unproject(...at),
    pressedAt: at,
    origins: indexes.map((index) => [state.map.objects[index].x, state.map.objects[index].y]),
    zOrigins: indexes.map((index) => state.map.objects[index].z),
    axis,
    shownAxis: axis,
    rise: 0,
    clicked: toObjectId(indexes[0]),
    combine: 'replace',
    moved: false,
    isArrow: true,
  };
  draw();
  return true;
};

const startRingDrag = (at: [number, number]): boolean => {
  const ring = getRing2d();

  if (!ring || !isOnRing2d(at)) {
    return false;
  }

  const origins = state.map.objects.slice();

  ring.indexes.forEach((index) => (origins[index] = { ...state.map.objects[index] }));
  state.drag = {
    kind: 'ring',
    centre: ring.centre,
    radius: ring.radius,
    indexes: ring.indexes,
    origins,
    lastAngle: getAngleAbout(ring.centre, unproject(...at)),
    turn: 0,
    shownTurn: 0,
    pressedAt: at,
    moved: false,
  };
  return true;
};

const dragRing = (drag: Extract<NonNullable<typeof state.drag>, { kind: 'ring' }>, at: [number, number], event: MouseEvent) => {
  drag.moved ||= isPastClickSlop(drag.pressedAt, at);
  if (!drag.moved) {
    return;
  }

  const angle = getAngleAbout(drag.centre, unproject(...at));

  drag.turn += wrapTurn(angle - drag.lastAngle);
  drag.lastAngle = angle;
  drag.shownTurn = isSnapping(event) ? snapTurn(drag.turn, TURN_SNAP) : drag.turn;
  for (const change of turnObjects(drag.origins, drag.indexes, drag.shownTurn, drag.centre)) {
    Object.assign(state.map.objects[change.index], { x: change.x, y: change.y, angle: change.angle });
  }
};

const PICK_OBJECT_DISTANCE = 100;

const PICK_VERTEX_DISTANCE = 64;

const toCanvasPoint = (event: Pick<MouseEvent, 'clientX' | 'clientY'>): [number, number] => {
  const rect = canvas.getBoundingClientRect();

  return [
    ((event.clientX - rect.left) * canvas.width) / rect.width,
    ((event.clientY - rect.top) * canvas.height) / rect.height,
  ];
};

const isLayerShown = (object: ObjectView): boolean =>
  isStart(object)
    ? state.layers.starts
    : isWaypoint(object)
      ? state.layers.waypoints
      : state.layers.objects;

const findNearestObject = ([x, y]: [number, number], limit = PICK_OBJECT_DISTANCE): ObjectView | undefined => {
  let best: ObjectView | undefined;
  let bestDistance = limit;

  for (const object of state.map.objects) {
    if (!isLayerShown(object) || !isObjectPickable(state.hideLockIndex, object.index)) {
      continue;
    }
    const [px, py] = project(object.x, object.y);
    const distance = (px - x) ** 2 + (py - y) ** 2;

    if (distance < bestDistance) {
      best = object;
      bestDistance = distance;
    }
  }
  return best;
};

const getHandledArea = (): number | undefined => {
  const areas = listSelected(state.selection, 'area');

  return areas.length === 1 && state.layers.areas ? areas[0] : undefined;
};

const findNearestVertex = ([x, y]: [number, number]): number | undefined => {
  const index = getHandledArea();
  const area = index === undefined ? undefined : state.map.triggerAreas[index];

  if (!area) {
    return undefined;
  }
  let best: number | undefined;
  let bestDistance = PICK_VERTEX_DISTANCE;

  area.points.forEach((point, at) => {
    const [px, py] = project(point[0], point[1]);
    const distance = (px - x) ** 2 + (py - y) ** 2;

    if (distance < bestDistance) {
      best = at;
      bestDistance = distance;
    }
  });
  return best;
};

const listBoxCandidates = (): BoxCandidate[] => [
  ...state.map.objects
    .filter((object) => isLayerShown(object) && isObjectPickable(state.hideLockIndex, object.index))
    .map((object) => ({ id: toObjectId(object.index), points: [project(object.x, object.y)] })),
  ...(state.layers.areas
    ? state.map.triggerAreas.flatMap((area, index) =>
        isAreaPickable(state.hideLockIndex, index) ? [{ id: toAreaId(index), points: area.points.map(([x, y]) => project(x, y)) }] : [],
      )
    : []),
];

const toggleLinkTo = (object: ObjectView): boolean => {
  const last = getLastSelected(state.selection, 'object');
  const chosen = last === undefined ? undefined : state.map.objects[last];

  if (!chosen || !isWaypoint(chosen) || !isWaypoint(object) || object === chosen) {
    return false;
  }
  if (!state.readOnly) {
    const from = getWaypointId(chosen);
    const to = getWaypointId(object);
    const present = state.map.waypointLinks.some((link) => link.from === from && link.to === to);

    if (from !== undefined && to !== undefined) {
      toggleLink(from, to, !present);
    }
  }
  return true;
};

const OBJECT_OVER_WATER_DISTANCE = 16;

export const getSelectTargetAt2d = (clientX: number, clientY: number): 'model' | 'other' | undefined => {
  const at = toCanvasPoint({ clientX, clientY });
  const area = pickArea(viewport2d, readPickSource(), clientX, clientY);
  const isTaken =
    (!state.readOnly && findNearestVertex(at) !== undefined) ||
    pickArrow2d(at) !== undefined ||
    isOnRing2d(at) ||
    !!findNearestObject(at, OBJECT_OVER_WATER_DISTANCE) ||
    (area !== undefined && isAreaPickable(state.hideLockIndex, area));

  return isTaken ? 'other' : findNearestObject(at) ? 'model' : undefined;
};

let isPressOnCanvas = false;

const onPointerDown = (event: PointerEvent, actions: MapActions) => {
  if (!state.heights || event.button !== 0) {
    return;
  }
  isPressOnCanvas = true;
  if (state.mode) {
    return;
  }
  canvas.setPointerCapture?.(event.pointerId);

  const at = toCanvasPoint(event);
  const vertex = findNearestVertex(at);

  if (vertex !== undefined && !state.readOnly) {
    const area = getHandledArea()!;
    const [x, y] = state.map.triggerAreas[area].points[vertex];

    state.drag = { kind: 'vertex', area, vertex, origin: [x, y], moved: false };
    return;
  }
  if (!event.altKey && (startArrowDrag(at) || startRingDrag(at))) {
    return;
  }

  const object = findNearestObject(at);

  if (object && event.altKey && toggleLinkTo(object)) {
    return;
  }

  const combine = getCombine(event);

  if (object) {
    const id = toObjectId(object.index);

    if (combine !== 'replace' || !state.selection.has(id) || state.readOnly) {
      actions.setSelection(combineSelection(state.selection, [id], combine));
    }
    if (!state.readOnly && state.selection.has(id)) {
      const indexes = listMovable(state.map.objects, listSelected(state.selection, 'object'));

      state.drag = {
        kind: 'objects',
        indexes,
        from: unproject(...at),
        pressedAt: at,
        origins: indexes.map((index) => [state.map.objects[index].x, state.map.objects[index].y]),
        zOrigins: indexes.map((index) => state.map.objects[index].z),
        axis: options?.values.axis ?? 'free',
        shownAxis: options?.values.axis ?? 'free',
        rise: 0,
        clicked: id,
        combine,
        moved: false,
      };
    }
    return;
  }

  const picked = pickArea(viewport2d, readPickSource(), event.clientX, event.clientY);
  const area = picked !== undefined && isAreaPickable(state.hideLockIndex, picked) ? picked : undefined;

  state.drag = { kind: 'box', from: at, to: at, combine, clicked: area !== undefined ? toAreaId(area) : undefined, moved: false };
};

const onPointerMove = (event: PointerEvent) => {
  const drag = state.drag;
  const at = toCanvasPoint(event);

  if (!drag) {
    if (!state.mode) {
      hoverHandle(at);
    }
    return;
  }
  if (drag.kind === 'box') {
    drag.to = at;
    drag.moved ||= isPastClickSlop(drag.from, at);
  } else if (drag.kind === 'objects') {
    drag.moved ||= isPastClickSlop(drag.pressedAt, at);
    if (!drag.moved) {
      return;
    }
    dragObjects(drag, { at, shiftKey: event.shiftKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey });
  } else if (drag.kind === 'ring') {
    dragRing(drag, at, event);
  } else {
    drag.moved = true;
    state.map.triggerAreas[drag.area].points[drag.vertex] = unproject(...at);
  }
  draw();
};

const dragObjects = (drag: Extract<MapDrag, { kind: 'objects' }>, pointer: NonNullable<Extract<MapDrag, { kind: 'objects' }>['last']>) => {
  const snapping = !!options?.isSnapping(pointer.ctrlKey || pointer.metaKey);
  const [x, y] = unproject(...pointer.at);

  drag.last = pointer;
  if (drag.axis === 'height') {
    const rise = y - drag.from[1];

    drag.shownAxis = 'height';
    drag.rise = snapping ? snapToGrid(rise, options!.values.grid) : rise;
    drag.indexes.forEach((index, at) => {
      const object = state.map.objects[index];

      object.x = drag.origins[at][0];
      object.y = drag.origins[at][1];
      object.z = drag.zOrigins[at] + drag.rise;
    });
  } else {
    let delta: [number, number] = [x - drag.from[0], y - drag.from[1]];

    drag.shownAxis = getEffectiveAxis(drag.axis, pointer.shiftKey, delta);
    if (snapping && drag.origins.length) {
      delta = snapDelta(drag.origins[0], delta, options!.values.grid);
    }
    delta = constrainDelta(delta, drag.shownAxis);
    drag.indexes.forEach((index, at) => {
      const object = state.map.objects[index];

      object.x = drag.origins[at][0] + delta[0];
      object.y = drag.origins[at][1] + delta[1];
      object.z = drag.zOrigins[at];
    });
  }
  showObjectDragHint(drag);
};

const showObjectDragHint = (drag: Extract<MapDrag, { kind: 'objects' }>) => {
  const count = drag.indexes.length === 1 ? l10n.t('1 object') : l10n.t('{0} objects', drag.indexes.length);
  const doing =
    drag.shownAxis === 'height'
      ? l10n.t('Raising {0} {1}{2}', count, drag.rise >= 0 ? '+' : '', Math.round(drag.rise * 10) / 10)
      : l10n.t('Moving {0}{1}', count, drag.shownAxis === 'free' ? '' : ` ${describeAxis(drag.shownAxis)}`);

  options?.showAxis(drag.shownAxis);
  showDragHint(l10n.t('{0} · X, Y, Z keep to an axis · Shift the main one · Ctrl flips snapping · Esc cancels', doing));
};

const endObjectDrag = () => {
  options?.showAxis();
  showDragHint(undefined);
};

export const takeAxisKey2d = (event: AxisKey): boolean => {
  const drag = state.drag;
  const axis = drag?.kind === 'objects' ? applyAxisKey(drag.axis, event) : undefined;

  if (drag?.kind !== 'objects' || !axis) {
    return false;
  }
  drag.axis = axis;
  drag.shownAxis = drag.axis;
  if (drag.moved && drag.last) {
    dragObjects(drag, drag.last);
  }
  draw();
  return true;
};

const onPointerUp = (event: PointerEvent, actions: MapActions) => {
  const drag = state.drag;
  const isPressed = isPressOnCanvas;

  state.drag = undefined;
  isPressOnCanvas = false;
  if (drag?.kind === 'objects') {
    endObjectDrag();
  }
  if (state.mode && event.button === 0) {
    if (isPressed) {
      onClick(event);
    }
    return;
  }
  if (!drag) {
    return;
  }
  if (drag.kind === 'box') {
    const things = drag.moved
      ? selectInBox(listBoxCandidates(), [
          Math.min(drag.from[0], drag.to[0]),
          Math.min(drag.from[1], drag.to[1]),
          Math.max(drag.from[0], drag.to[0]),
          Math.max(drag.from[1], drag.to[1]),
        ])
      : drag.clicked
        ? [drag.clicked]
        : [];

    actions.setSelection(combineSelection(state.selection, things, drag.combine));
    return;
  }
  if (!drag.moved) {
    const selection = drag.kind === 'objects' ? getClickSelection(drag, state.selection) : undefined;

    if (selection) {
      actions.setSelection(selection);
    }
    return;
  }
  if (drag.kind === 'objects') {
    sendMoves(drag.indexes, drag.origins, drag.shownAxis === 'height' ? drag.rise : undefined);
  } else if (drag.kind === 'ring') {
    sendBatch({
      edits: toObjectEdits(drag.origins, turnObjects(drag.origins, drag.indexes, drag.shownTurn, drag.centre)),
      label: labelTurn(drag.indexes.length),
    });
  } else {
    const area = state.map.triggerAreas[drag.area];

    sendEdit({
      kind: 'areaSet',
      index: drag.area,
      points: area.points.map(([x, y]) => [roundTo(x), roundTo(y)]),
      label: labelMovePoint(area.name),
    });
  }
};

export const cancelDrag = (): boolean => {
  const drag = state.drag;

  if (!drag) {
    return false;
  }
  state.drag = undefined;
  if (drag.kind === 'objects') {
    endObjectDrag();
  }
  restoreDrag(drag, state.map);
  draw();
  return true;
};

const onClick = (event: MouseEvent) => {
  if (!state.heights || !state.mode || state.readOnly) {
    return;
  }
  const [x, y] = unproject(...toCanvasPoint(event));

  placeAt(x, y);
};

const getMapExtent = (): [number, number, number, number] => {
  const heights = state.heights;

  if (!heights) {
    return [0, 0, 0, 0];
  }

  const origin = -heights.border * CELL_SIZE;

  return [origin, origin, origin + (heights.width - 1) * CELL_SIZE, origin + (heights.height - 1) * CELL_SIZE];
};

export const viewport2d: ToolViewport = {
  view: '2d',
  element: canvas,
  get extent() {
    return getMapExtent();
  },
  toClient(x, y) {
    if (!state.heights) {
      return undefined;
    }

    const rect = canvas.getBoundingClientRect();
    const [px, py] = project(x, y);

    return [rect.left + (px * rect.width) / Math.max(canvas.width, 1), rect.top + (py * rect.height) / Math.max(canvas.height, 1)];
  },
  toWorld(clientX, clientY) {
    if (!state.heights) {
      return undefined;
    }

    const [x, y] = unproject(...toCanvasPoint({ clientX, clientY }));
    const [minX, minY, maxX, maxY] = getMapExtent();

    return x >= minX && x <= maxX && y >= minY && y <= maxY ? [x, y] : undefined;
  },
  getMarker(index) {
    const object = state.map.objects[index];
    const at = object && viewport2d.toClient(object.x, object.y);

    return at ? { at, top: at } : undefined;
  },
  redraw: () => draw(),
  invalidate: () => draw(),
};

export const listenToCanvas = (
  actions: MapActions,
  router: ToolRouter,
  selectOptions?: SelectOptions,
  wrapSelect: (handler: ToolHandler) => ToolHandler = (handler) => handler,
  showHint: (hint: string | undefined) => void = () => {},
): void => {
  options = selectOptions;
  showDragHint = showHint;
  router.setHandler(
    'select',
    '2d',
    wrapSelect({
      pointerdown: (event) => onPointerDown(event, actions),
      pointermove: onPointerMove,
      pointerup: (event) => onPointerUp(event, actions),
      pointerleave: () => {
        if (state.hotHandle && !state.drag) {
          state.hotHandle = undefined;
          draw();
        }
      },
    }),
  );
  router.listen(canvas, '2d');

  const onKeyDown = createMapKeyHandler(
    {
      isHidden: () => !!canvas.hidden || router.tool !== 'select',
      isTyping,
      cancelMode: () => setMode(undefined),
      deleteSelected,
    },
  );

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keydown', (event) => {
    const action = get2dSelectKeyAction(event);

    if (!action || canvas.hidden || router.tool !== 'select' || state.mode || isTyping()) {
      return;
    }
    if (action.kind === 'raise' && !isMapFocused(document.activeElement, canvas)) {
      return;
    }
    if (runSelectKey(action, () => {})) {
      event.preventDefault();
    }
  });
};
