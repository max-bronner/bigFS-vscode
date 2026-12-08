import { cyclePick, pickMarkers, stackPicks, type PickRay } from '../../game/terrain/objectPick';
import type { Vec3 } from '../../game/terrain/terrainLighting';
import { element } from '../shared/element';
import { showNotice } from '../shared/noticeBar';
import { labelMove, labelRaise, labelTurn } from './editLabels';
import { isPastClickSlop } from './mapDrag';
import { isObjectLayerShown, isWaypoint } from './mapModel';
import { combineSelection, formatCount, getCombine, getLastSelected, listObjectCandidates, listSelected, selectInBox, toAreaId, toObjectId } from './mapSelection';
import type { MapThingId, SelectionCombine } from './mapSelection';
import { isObjectPickable } from './hideLock';
import { placeObjects } from './modes';
import { applyAxisKey, buildAxisGuide, constrainDelta, describeAxis, getEffectiveAxis, raiseObjects, type AxisKey, type MoveAxis } from './moveAxis';
import { buildGizmoArrows, getArrowMove, getAxisParameter, getWorldPerPixel, pickGizmoArrow, type GizmoAxis, type GizmoProjection } from './objectGizmo';
import { runSelectKey, sendBatch } from './objectEdits';
import { findTemplate, playground } from './playgroundStore';
import type { ObjectView } from './protocol';
import { getSelectKeyAction } from './selectKeys';
import type { SelectOptions } from './selectOptions';
import {
  TURN_SNAP,
  getGroupCentre,
  isRoadPoint,
  listMovable,
  moveObjects,
  snapDelta,
  snapToGrid,
  snapTurn,
  toObjectEdits,
  turnObjects,
} from './selectionEdits';
import type { ObjectPlacementChange } from './selectionEdits';
import { describeMarked, paintSelection, splitMarked } from './selectionPaint';
import type { SelectionMark, SelectionPicture } from './selectionPaint';
import {
  MARKER_RADIUS,
  MIN_RING_PIXELS,
  buildBrackets,
  buildGroundArc,
  buildGroundRing,
  formatTurn,
  getAngleAbout,
  getFootprintRadius,
  getPolylineDistance,
  getRotationRing,
  isBehindGround,
  wrapTurn,
} from './selectionShapes';
import { state } from './state';
import { announce } from './statusRegion';
import { MARKER_HEIGHT, type TerrainScene } from './terrainScene';
import type { ToolHandler } from './toolRouter';
import { l10n } from '../../core/l10n';

export interface SelectTool3dHost {
  setSelection(selection: Set<MapThingId>): void;
  options: SelectOptions;
  showHint(hint: string | undefined): void;
  isActive(): boolean;
  pickArea(clientX: number, clientY: number): number | undefined;
  onHoverChanged(): void;
}

export interface SelectTool3d {
  attach(scene: TerrainScene): ToolHandler;
  detach(): void;
  cancel(): boolean;
  isBusy(): boolean;
  startPlacing(template: string): void;
  isPlacing(): boolean;
  frameSelection(): void;
  repaint(): void;
  getHover(): { object: number | undefined; area: number | undefined };
  getTargetAt(clientX: number, clientY: number): 'model' | 'other' | undefined;
  takeAxisKey(event: AxisKey): boolean;
}

const MARKER_PICK_PIXELS = 8;
const RING_PICK_PIXELS = 7;
const GHOST_TURN = Math.PI / 12;

type MovePointer = Pick<PointerEvent, 'clientX' | 'clientY' | 'shiftKey' | 'ctrlKey' | 'metaKey'>;

const HEIGHT_SAMPLE = 10;

type Press =
  | { kind: 'alt'; x: number; y: number; id: number; moved: boolean }
  | { kind: 'box'; x: number; y: number; id: number; moved: boolean; combine: SelectionCombine; area?: number }
  | {
      kind: 'move';
      x: number;
      y: number;
      id: number;
      moved: boolean;
      hit: number;
      combine: SelectionCombine;
      grabbed: Vec3 | undefined;
      indexes: number[];
      origins: ObjectView[];
      changes: ObjectPlacementChange[];
      axis: MoveAxis;
      shownAxis: MoveAxis;
      rise: number;
      last?: MovePointer;
      arrow?: { origin: Vec3; ray: PickRay };
    }
  | {
      kind: 'ring';
      x: number;
      y: number;
      id: number;
      moved: boolean;
      centre: [number, number];
      radius: number;
      startAngle: number;
      lastAngle: number;
      turn: number;
      shownTurn: number;
      indexes: number[];
      origins: ObjectView[];
      changes: ObjectPlacementChange[];
    };

const snapshotOrigins = (indexes: readonly number[]): ObjectView[] => {
  const origins = state.map.objects.slice();

  for (const index of indexes) {
    origins[index] = { ...state.map.objects[index] };
  }
  return origins;
};

const applyChanges = (changes: readonly ObjectPlacementChange[]) => {
  for (const change of changes) {
    const object = state.map.objects[change.index];

    if (object) {
      object.x = change.x;
      object.y = change.y;
      object.z = change.z;
      object.angle = change.angle;
    }
  }
};

export const createSelectTool3d = (host: SelectTool3dHost): SelectTool3d => {
  let scene: TerrainScene | undefined;
  let overlay: HTMLCanvasElement | undefined;
  let removePass: (() => void) | undefined;
  let press: Press | undefined;
  let hovered: number | undefined;
  let hoveredArea: number | undefined;
  let lastAlt: { stack: number[]; picked: number } | undefined;
  let placing: { template: string; angle: number } | undefined;
  let ghostAngle = 0;
  let hot: GizmoAxis | 'ring' | undefined;
  let lastEye: Vec3 | undefined;
  const box = element('div', undefined, 'playground-selection-box map-selection-box');

  box.hidden = true;

  const groundHeight = (x: number, y: number) => scene?.getGroundPoint(x, y)[2] ?? 0;
  const listSelectedObjects = () => listSelected(state.selection, 'object').filter((index) => state.map.objects[index]);

  const getFoot = (index: number): Vec3 => {
    const object = state.map.objects[index];

    return (scene?.getObjectShape(index) && scene.getObjectPosition(index)) || [object.x, object.y, groundHeight(object.x, object.y) + object.z];
  };

  const listMarkers = (clientX: number, clientY: number): number[] => {
    if (!scene) {
      return [];
    }

    const shown = scene;

    return pickMarkers(
      [clientX, clientY],
      state.map.objects.flatMap((object) => {
        if (
          isRoadPoint(object) ||
          !isObjectLayerShown(object, state.layers) ||
          !isObjectPickable(state.hideLockIndex, object.index) ||
          (!isWaypoint(object) && (shown.getObjectShape(object.index) || !state.layers.markers))
        ) {
          return [];
        }

        const foot = getFoot(object.index);

        return [{ id: object.index, at: shown.projectToClient(foot), top: shown.projectToClient([foot[0], foot[1], foot[2] + MARKER_HEIGHT]) }];
      }),
      MARKER_PICK_PIXELS,
    );
  };

  const pickStack = (clientX: number, clientY: number): number[] => {
    if (!scene) {
      return [];
    }

    const models = scene
      .pickModels(clientX, clientY)
      .filter(
        (index) =>
          state.map.objects[index] && isObjectLayerShown(state.map.objects[index], state.layers) && isObjectPickable(state.hideLockIndex, index),
      );

    return stackPicks(models, listMarkers(clientX, clientY));
  };

  const getRing = () => {
    if (!scene || state.readOnly || placing || !host.isActive()) {
      return undefined;
    }

    const indexes = listMovable(state.map.objects, listSelectedObjects());
    const members = indexes.map((index) => {
      const object = state.map.objects[index];
      const shape = scene!.getObjectShape(index);

      return { x: object.x, y: object.y, radius: getFootprintRadius(shape?.bounds, shape?.scale) };
    });
    const ring = getRotationRing(members);

    if (!ring) {
      return undefined;
    }

    const ground = groundHeight(ring.centre[0], ring.centre[1]);
    const middle = scene.projectToClient([ring.centre[0], ring.centre[1], ground]);
    const edge = scene.projectToClient([ring.centre[0] + ring.radius, ring.centre[1], ground]);
    const pixels = middle && edge ? Math.hypot(edge[0] - middle[0], edge[1] - middle[1]) : MIN_RING_PIXELS;
    const radius = pixels > 0 && pixels < MIN_RING_PIXELS ? (ring.radius * MIN_RING_PIXELS) / pixels : ring.radius;
    const last = getLastSelected(state.selection, 'object');
    const facing = last !== undefined && state.map.objects[last] ? state.map.objects[last].angle : 0;

    return { centre: ring.centre, radius, indexes, facing };
  };

  const projectToClient: GizmoProjection = (point) => scene?.projectToClient(point);

  const getGizmo = (project: GizmoProjection) => {
    const ring = getRing();

    if (!ring) {
      return undefined;
    }

    const last = getLastSelected(state.selection, 'object');
    const anchorIndex = last !== undefined && ring.indexes.includes(last) ? last : ring.indexes[0];
    const anchor: Vec3 =
      ring.indexes.length === 1 ? getFoot(ring.indexes[0]) : [ring.centre[0], ring.centre[1], groundHeight(ring.centre[0], ring.centre[1])];
    const worldPerPixel = getWorldPerPixel(anchor, project, lastEye);

    return { anchor, anchorIndex, arrows: worldPerPixel ? buildGizmoArrows(anchor, worldPerPixel, project) : [] };
  };

  const pickArrow = (clientX: number, clientY: number): GizmoAxis | undefined => {
    const gizmo = getGizmo(projectToClient);

    return gizmo && pickGizmoArrow([clientX, clientY], gizmo.arrows, projectToClient);
  };

  const isOnRing = (clientX: number, clientY: number): boolean => {
    const ring = getRing();

    if (!ring || !scene) {
      return false;
    }

    const shown = scene;
    const points = buildGroundRing(ring.centre, ring.radius, groundHeight).map((point) => shown.projectToClient(point));

    return getPolylineDistance([clientX, clientY], points) <= RING_PICK_PIXELS;
  };

  const buildMark = (index: number, eye: Vec3): SelectionMark => {
    const shape = scene?.getObjectShape(index);
    const foot = getFoot(index);

    return {
      ring: buildGroundRing([foot[0], foot[1]], getFootprintRadius(shape?.bounds, shape?.scale), groundHeight),
      brackets: shape ? buildBrackets(shape.transform, shape.bounds) : [],
      isBehind: isBehindGround(eye, foot, groundHeight),
    };
  };

  let markedSaid: string | undefined;

  const buildPicture = (eye: Vec3, project: GizmoProjection): SelectionPicture => {
    const selected = listSelectedObjects().filter((index) => isObjectLayerShown(state.map.objects[index], state.layers));
    const { marked, dotted } = splitMarked(selected);
    const picture: SelectionPicture = { selected: marked.map((index) => buildMark(index, eye)), dots: dotted.map(getFoot) };
    const said = describeMarked(selected.length);

    if (said !== markedSaid) {
      markedSaid = said;
      if (said) {
        announce(said);
      }
    }
    if (hovered !== undefined && host.isActive() && !state.selection.has(toObjectId(hovered)) && state.map.objects[hovered]) {
      picture.hovered = buildMark(hovered, eye);
    }

    const ring = press?.kind === 'ring' ? { ...press, facing: getRingFacing(press) } : getRing();

    if (ring) {
      const angle = ring.facing;
      const knobX = ring.centre[0] + Math.cos(angle) * ring.radius;
      const knobY = ring.centre[1] + Math.sin(angle) * ring.radius;
      const knob: Vec3 = [knobX, knobY, groundHeight(knobX, knobY) + 0.5];

      picture.ring = { ring: buildGroundRing(ring.centre, ring.radius, groundHeight), knob, isHot: press?.kind === 'ring' || (!press && hot === 'ring') };
      if (press?.kind === 'ring' && press.moved) {
        picture.ring.arc = buildGroundArc(ring.centre, ring.radius, angle - press.shownTurn, press.shownTurn, groundHeight);
        picture.ring.label = formatTurn(press.shownTurn);
        picture.ring.labelAt = knob;
      }
    }
    const gizmo = press?.kind === 'ring' ? undefined : getGizmo(project);

    if (gizmo) {
      const dragged = press?.kind === 'move' && press.arrow ? press.shownAxis : undefined;

      picture.arrows = gizmo.arrows.map((arrow) => ({ ...arrow, isHot: press ? arrow.axis === dragged : arrow.axis === hot }));
    }
    if (press?.kind === 'move' && press.moved && press.shownAxis !== 'free' && state.map.objects[press.hit]) {
      const line = buildAxisGuide(getFoot(press.hit), press.shownAxis, groundHeight);

      if (line) {
        picture.guide = { line, label: press.shownAxis === 'height' ? l10n.t('Height') : press.shownAxis.toUpperCase() };
      }
    }
    return picture;
  };

  const getRingFacing = (ring: Extract<Press, { kind: 'ring' }>) => {
    const last = getLastSelected(state.selection, 'object');

    return last !== undefined && state.map.objects[last] ? state.map.objects[last].angle : ring.startAngle + ring.shownTurn;
  };

  const paint = (viewProjection: Float32Array, eye: Vec3) => {
    if (!overlay || !scene) {
      return;
    }

    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(scene.canvas.clientWidth * ratio);
    const height = Math.round(scene.canvas.clientHeight * ratio);

    if (overlay.width !== width || overlay.height !== height) {
      overlay.width = width;
      overlay.height = height;
    }

    const context = overlay.getContext('2d');

    if (!context) {
      return;
    }
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, width, height);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);

    const m = viewProjection;
    const cssWidth = width / ratio;
    const cssHeight = height / ratio;

    const project: GizmoProjection = ([x, y, z]) => {
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];

      if (w <= 0.001) {
        return undefined;
      }
      return [
        (((m[0] * x + m[4] * y + m[8] * z + m[12]) / w + 1) / 2) * cssWidth,
        ((1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w) / 2) * cssHeight,
      ];
    };

    lastEye = eye;
    paintSelection(context, buildPicture(eye, project), project);
  };

  const repaint = () => scene?.requestDraw();

  const showBox = (fromX: number, fromY: number, toX: number, toY: number) => {
    const parent = box.parentElement?.getBoundingClientRect();

    if (!parent) {
      return;
    }
    Object.assign(box.style, {
      left: `${Math.min(fromX, toX) - parent.left}px`,
      top: `${Math.min(fromY, toY) - parent.top}px`,
      width: `${Math.abs(toX - fromX)}px`,
      height: `${Math.abs(toY - fromY)}px`,
    });
    box.hidden = false;
  };

  const select = (things: readonly MapThingId[], combine: SelectionCombine) =>
    host.setSelection(combineSelection(state.selection, things, combine));

  const selectBox = (fromX: number, fromY: number, toX: number, toY: number, combine: SelectionCombine) => {
    const shown = scene;

    if (!shown) {
      return;
    }

    const candidates = listObjectCandidates(state.map.objects, state.layers, (object) =>
      isObjectPickable(state.hideLockIndex, object.index) ? shown.projectToClient(getFoot(object.index)) : undefined,
    );

    select(selectInBox(candidates, [Math.min(fromX, toX), Math.min(fromY, toY), Math.max(fromX, toX), Math.max(fromY, toY)]), combine);
  };

  const startMove = (current: Extract<Press, { kind: 'move' }>) => {
    const selected = listSelectedObjects();
    const indexes = listMovable(state.map.objects, selected);

    if (indexes.length < selected.length) {
      showNotice(l10n.t('Road points stay where they are: their ends join others by position, which the Roads tool will move together'));
    }
    current.indexes = indexes;
    current.origins = snapshotOrigins(indexes);
    showMoveHint(current);
  };

  const showMoveHint = (current: Extract<Press, { kind: 'move' }>) => {
    const count = formatCount(current.indexes.length, 'object');
    const doing =
      current.shownAxis === 'height'
        ? l10n.t('Raising {0} {1}{2}', count, current.rise >= 0 ? '+' : '', Math.round(current.rise * 10) / 10)
        : l10n.t('Moving {0}{1}', count, current.shownAxis === 'free' ? '' : ` ${describeAxis(current.shownAxis)}`);

    host.options.showAxis(current.shownAxis);
    host.showHint(l10n.t('{0} · X, Y, Z keep to an axis · Shift the main one · Ctrl flips snapping · Esc cancels', doing));
  };

  const getHeightScale = (foot: Vec3): number => {
    const at = scene?.projectToClient(foot);
    const up = scene?.projectToClient([foot[0], foot[1], foot[2] + HEIGHT_SAMPLE]);
    const across = scene?.projectToClient([foot[0] + HEIGHT_SAMPLE, foot[1], foot[2]]);
    const pixels = at && up ? Math.hypot(up[0] - at[0], up[1] - at[1]) : 0;
    const flat = at && across ? Math.hypot(across[0] - at[0], across[1] - at[1]) : 0;

    return HEIGHT_SAMPLE / Math.max(pixels > 2 ? pixels : flat, 0.5);
  };

  const dragMove = (current: Extract<Press, { kind: 'move' }>, pointer: MovePointer) => {
    current.last = { clientX: pointer.clientX, clientY: pointer.clientY, shiftKey: pointer.shiftKey, ctrlKey: pointer.ctrlKey, metaKey: pointer.metaKey };

    const anchor = current.origins[current.hit] ?? current.origins[current.indexes[0]];
    const isSnapping = host.options.isSnapping(pointer.ctrlKey || pointer.metaKey);

    if (!current.indexes.length || !anchor) {
      return;
    }

    const arrowMove = current.arrow && current.axis !== 'free' ? getArrowDrag(current, pointer, isSnapping) : undefined;

    if (arrowMove) {
      current.shownAxis = current.axis;
      current.rise = arrowMove.rise;
      current.changes =
        current.axis === 'height'
          ? raiseObjects(current.origins, current.indexes, arrowMove.rise)
          : moveObjects(current.origins, current.indexes, arrowMove.delta, { groundHeight, followGround: host.options.values.followGround });
    } else if (current.axis === 'height') {
      const foot: Vec3 = [anchor.x, anchor.y, groundHeight(anchor.x, anchor.y) + anchor.z];
      const rise = (current.y - pointer.clientY) * getHeightScale(foot);

      current.shownAxis = 'height';
      current.rise = isSnapping ? snapToGrid(rise, host.options.values.grid) : rise;
      current.changes = raiseObjects(current.origins, current.indexes, current.rise);
    } else {
      const ground = scene?.pickGround(pointer.clientX, pointer.clientY);

      if (!ground || !current.grabbed) {
        return;
      }

      let delta: [number, number] = [ground[0] - current.grabbed[0], ground[1] - current.grabbed[1]];

      current.shownAxis = getEffectiveAxis(current.axis, pointer.shiftKey, delta);
      if (isSnapping) {
        delta = snapDelta([anchor.x, anchor.y], delta, host.options.values.grid);
      }
      current.changes = moveObjects(current.origins, current.indexes, constrainDelta(delta, current.shownAxis), {
        groundHeight,
        followGround: host.options.values.followGround,
      });
    }
    applyChanges(current.changes);
    scene?.previewObjects(current.indexes);
    showMoveHint(current);
  };

  const getArrowDrag = (current: Extract<Press, { kind: 'move' }>, pointer: MovePointer, isSnapping: boolean) => {
    const anchor = current.origins[current.hit] ?? current.origins[current.indexes[0]];
    const ray = scene?.getRay(pointer.clientX, pointer.clientY);

    if (!current.arrow || current.axis === 'free' || !ray || !anchor) {
      return undefined;
    }

    const start = getAxisParameter(current.arrow.ray, current.arrow.origin, current.axis);
    const now = getAxisParameter(ray, current.arrow.origin, current.axis);

    return start === undefined || now === undefined
      ? undefined
      : getArrowMove(current.axis, now - start, [anchor.x, anchor.y], isSnapping ? host.options.values.grid : undefined);
  };

  const dragRing = (current: Extract<Press, { kind: 'ring' }>, event: PointerEvent) => {
    const ground = scene?.pickGround(event.clientX, event.clientY);

    if (!ground) {
      return;
    }

    const angle = getAngleAbout(current.centre, [ground[0], ground[1]]);

    current.turn += wrapTurn(angle - current.lastAngle);
    current.lastAngle = angle;
    current.shownTurn = host.options.isSnapping(event.ctrlKey || event.metaKey) ? snapTurn(current.turn, TURN_SNAP) : current.turn;
    current.changes = turnObjects(current.origins, current.indexes, current.shownTurn, current.centre);
    applyChanges(current.changes);
    scene?.previewObjects(current.indexes);
    host.showHint(l10n.t('Turning {0} {1} · Ctrl flips snapping · Esc cancels', formatCount(current.indexes.length, 'object'), formatTurn(current.shownTurn)));
  };

  const restore = (current: Extract<Press, { kind: 'move' | 'ring' }>) => {
    applyChanges(
      current.indexes.map((index) => {
        const origin = current.origins[index];

        return { index, x: origin.x, y: origin.y, z: origin.z, angle: origin.angle };
      }),
    );
    scene?.previewObjects(current.indexes);
  };

  const commit = (current: Extract<Press, { kind: 'move' | 'ring' }>) => {
    const edits = toObjectEdits(current.origins, current.changes);

    if (!edits.length) {
      return;
    }
    const isRaise = current.kind === 'move' && current.shownAxis === 'height';

    sendBatch({
      edits,
      label:
        current.kind === 'ring'
          ? labelTurn(current.indexes.length)
          : current.shownAxis === 'height'
            ? labelRaise(current.indexes.length, current.rise)
            : labelMove(current.indexes.length),
    });
    const objects = formatCount(current.indexes.length, 'object');

    announce(isRaise ? l10n.t('Raised {0}', objects) : current.kind === 'move' ? l10n.t('Moved {0}', objects) : l10n.t('Turned {0}', objects));
  };

  const endPress = () => {
    if (press?.kind === 'move') {
      host.options.showAxis();
    }
    press = undefined;
    box.hidden = true;
    host.showHint(placing ? describePlacing() : undefined);
  };

  const describePlacing = () => (placing ? l10n.t('Click to place {0} · Q / E turn · Shift keeps placing · Esc stops', placing.template) : '');

  const setGhost = (at: Vec3 | undefined) => {
    playground.ghost =
      placing && at ? { template: placing.template, position: at, angle: placing.angle, houseColour: null, isPlaceable: true } : undefined;
    repaint();
  };

  const stopPlacing = () => {
    placing = undefined;
    playground.ghost = undefined;
    scene?.canvas.classList.remove('placing');
    host.showHint(undefined);
    repaint();
  };

  const placeAtPoint = (at: Vec3, isKept: boolean) => {
    if (!placing) {
      return;
    }
    placeObjects([{ template: placing.template, x: at[0], y: at[1], angle: placing.angle }]);
    if (!isKept) {
      stopPlacing();
    }
  };

  const handler: ToolHandler = {
    claimsPointer: (event) => event.button === 0 && !event.altKey,
    pointerdown(event) {
      if (event.button !== 0 || !scene) {
        return;
      }
      if (event.altKey) {
        press = { kind: 'alt', x: event.clientX, y: event.clientY, id: event.pointerId, moved: false };
        return;
      }
      scene.canvas.setPointerCapture?.(event.pointerId);
      if (placing) {
        press = { kind: 'box', x: event.clientX, y: event.clientY, id: event.pointerId, moved: false, combine: 'replace' };
        return;
      }

      const base = { x: event.clientX, y: event.clientY, id: event.pointerId, moved: false };
      const arrow = pickArrow(event.clientX, event.clientY);
      const gizmo = arrow && getGizmo(projectToClient);
      const pressed = gizmo?.arrows.find((shown) => shown.axis === arrow);
      const ray = arrow && scene.getRay(event.clientX, event.clientY);

      if (arrow && gizmo && pressed && ray) {
        press = {
          ...base,
          kind: 'move',
          hit: gizmo.anchorIndex,
          combine: 'replace',
          grabbed: scene.pickGround(event.clientX, event.clientY),
          indexes: [],
          origins: [],
          changes: [],
          axis: arrow,
          shownAxis: arrow,
          rise: 0,
          arrow: { origin: pressed.from, ray },
        };
        repaint();
        return;
      }
      if (isOnRing(event.clientX, event.clientY)) {
        const ring = getRing()!;
        const ground = scene.pickGround(event.clientX, event.clientY);
        const angle = ground ? getAngleAbout(ring.centre, [ground[0], ground[1]]) : ring.facing;

        press = {
          ...base,
          kind: 'ring',
          centre: ring.centre,
          radius: ring.radius,
          startAngle: angle,
          lastAngle: angle,
          turn: 0,
          shownTurn: 0,
          indexes: ring.indexes,
          origins: snapshotOrigins(ring.indexes),
          changes: [],
        };
        return;
      }

      const hit = pickStack(event.clientX, event.clientY)[0];
      const combine = getCombine(event);

      if (hit === undefined) {
        const area = host.pickArea(event.clientX, event.clientY);

        press = { ...base, kind: 'box', combine, area };
        return;
      }

      const id = toObjectId(hit);

      if (combine !== 'replace' || !state.selection.has(id)) {
        select([id], combine);
      }
      if (!state.readOnly && state.selection.has(id)) {
        press = {
          ...base,
          kind: 'move',
          hit,
          combine,
          grabbed: scene.pickGround(event.clientX, event.clientY),
          indexes: [],
          origins: [],
          changes: [],
          axis: host.options.values.axis,
          shownAxis: host.options.values.axis,
          rise: 0,
        };
      }
    },
    pointermove(event) {
      if (!scene) {
        return;
      }
      if (!press) {
        if (placing) {
          setGhost(scene.pickGround(event.clientX, event.clientY));
          return;
        }

        const arrow = pickArrow(event.clientX, event.clientY);
        const isRing = !arrow && isOnRing(event.clientX, event.clientY);
        const nextHot = arrow ?? (isRing ? 'ring' : undefined);
        const next = nextHot ? undefined : pickStack(event.clientX, event.clientY)[0];
        const nextArea = nextHot || next !== undefined ? undefined : host.pickArea(event.clientX, event.clientY);

        scene.canvas.classList.toggle('over-handle', next === undefined && (!!nextHot || nextArea !== undefined));
        if (next !== hovered || nextArea !== hoveredArea || nextHot !== hot) {
          hovered = next;
          hoveredArea = nextArea;
          hot = nextHot;
          host.onHoverChanged();
          repaint();
        }
        return;
      }
      if (event.pointerId !== press.id) {
        return;
      }
      if (!press.moved && isPastClickSlop([press.x, press.y], [event.clientX, event.clientY])) {
        press.moved = true;
        if (press.kind === 'move') {
          startMove(press);
        }
      }
      if (!press.moved) {
        return;
      }
      if (press.kind === 'move') {
        dragMove(press, event);
      } else if (press.kind === 'ring') {
        dragRing(press, event);
      } else if (press.kind === 'box' && !placing) {
        showBox(press.x, press.y, event.clientX, event.clientY);
      }
    },
    pointercancel() {
      if (press) {
        tool.cancel();
      }
    },
    pointerleave() {
      if (!press && placing) {
        setGhost(undefined);
      }
      if ((hovered !== undefined || hoveredArea !== undefined || hot) && !press) {
        hovered = undefined;
        hoveredArea = undefined;
        hot = undefined;
        host.onHoverChanged();
        repaint();
      }
    },
    pointerup(event) {
      const done = press;

      if (scene?.canvas.hasPointerCapture?.(event.pointerId)) {
        scene.canvas.releasePointerCapture(event.pointerId);
      }
      if (!done || event.pointerId !== done.id) {
        return;
      }
      endPress();
      if (done.kind === 'alt') {
        if (!isPastClickSlop([done.x, done.y], [event.clientX, event.clientY])) {
          const stack = pickStack(event.clientX, event.clientY);
          const picked = cyclePick(stack, lastAlt);

          lastAlt = picked === undefined ? undefined : { stack, picked };
          select(picked === undefined ? [] : [toObjectId(picked)], 'replace');
        }
        return;
      }
      if (placing) {
        if (!done.moved) {
          const at = scene?.pickGround(event.clientX, event.clientY);

          if (at) {
            placeAtPoint(at, event.shiftKey);
          }
        }
        return;
      }
      if (done.kind === 'box') {
        if (done.moved) {
          selectBox(done.x, done.y, event.clientX, event.clientY, done.combine);
        } else if (done.area !== undefined) {
          select([toAreaId(done.area)], done.combine);
        } else if (done.combine === 'replace') {
          select([], 'replace');
        }
        return;
      }
      if (done.kind === 'move' && !done.moved) {
        if (done.combine === 'replace' && state.selection.size > 1 && !done.arrow) {
          select([toObjectId(done.hit)], 'replace');
        }
        return;
      }
      if (done.moved) {
        commit(done);
      }
      repaint();
    },
    keydown(event) {
      if (placing && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (event.code === 'KeyQ' || event.code === 'KeyE') {
          placing.angle += event.code === 'KeyQ' ? GHOST_TURN : -GHOST_TURN;
          ghostAngle = placing.angle;
          if (playground.ghost) {
            playground.ghost.angle = placing.angle;
          }
          repaint();
        } else if (event.key === 'Enter' && scene) {
          const focus = scene.getView().focus;

          placeAtPoint(scene.getGroundPoint(focus[0], focus[1]), event.shiftKey);
        } else {
          return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }

      if (tool.isBusy()) {
        return;
      }

      const action = getSelectKeyAction(event);

      if (action && runSelectKey(action, () => tool.frameSelection())) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
  };

  const tool: SelectTool3d = {
    attach(next) {
      tool.detach();
      scene = next;
      overlay = element('canvas', undefined, 'edit-overlay');
      overlay.setAttribute('aria-hidden', 'true');
      next.canvas.after(overlay);
      next.canvas.parentElement?.append(box);
      removePass = next.addPass({
        drawTransparent(frame) {
          if (!frame.isMirror) {
            paint(frame.viewProjection, frame.eye);
          }
        },
      });
      return handler;
    },
    detach() {
      tool.cancel();
      removePass?.();
      removePass = undefined;
      overlay?.remove();
      overlay = undefined;
      box.remove();
      scene = undefined;
      hovered = undefined;
      hoveredArea = undefined;
      hot = undefined;
    },
    cancel() {
      const current = press;

      if (current) {
        if ((current.kind === 'move' || current.kind === 'ring') && current.moved) {
          restore(current);
        }
        endPress();
        repaint();
        return true;
      }
      if (placing) {
        stopPlacing();
        return true;
      }
      return false;
    },
    isBusy: () => !!placing || (!!press && press.moved),
    startPlacing(template) {
      findTemplate(template);
      placing = { template, angle: ghostAngle };
      scene?.canvas.classList.add('placing');
      scene?.canvas.focus();
      host.showHint(describePlacing());
    },
    isPlacing: () => !!placing,
    frameSelection() {
      const indexes = listSelectedObjects();

      if (!scene || !indexes.length) {
        return;
      }

      const [x, y] = getGroupCentre(state.map.objects, indexes);
      const radius = Math.max(
        MARKER_RADIUS * 4,
        ...indexes.map((index) => Math.hypot(state.map.objects[index].x - x, state.map.objects[index].y - y)),
      );

      scene.frameArea([x, y, groundHeight(x, y)], radius);
    },
    repaint,
    getHover: () => ({ object: host.isActive() ? hovered : undefined, area: host.isActive() ? hoveredArea : undefined }),
    takeAxisKey(event) {
      const axis = press?.kind === 'move' ? applyAxisKey(press.axis, event) : undefined;

      if (press?.kind !== 'move' || !axis) {
        return false;
      }
      press.axis = axis;
      press.shownAxis = press.axis;
      if (press.moved && press.last) {
        dragMove(press, press.last);
      }
      repaint();
      return true;
    },
    getTargetAt: (clientX, clientY) =>
      pickArrow(clientX, clientY) !== undefined ||
      isOnRing(clientX, clientY) || listMarkers(clientX, clientY).length > 0
        ? 'other'
        : pickStack(clientX, clientY).length > 0
          ? 'model'
          : host.pickArea(clientX, clientY) !== undefined
            ? 'other'
            : undefined,
  };

  return tool;
};
