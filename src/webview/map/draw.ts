import { canvas, context } from './elements';
import {
  isStart,
  isWaypoint,
  getObjectName,
  projectToCanvas,
  shadeRelief,
  unprojectFromCanvas,
  waypointsById,
} from './mapModel';
import { getLastSelected, listSelected, toAreaId, toObjectId } from './mapSelection';
import { listMovable } from './selectionEdits';
import { buildAxisGuide } from './moveAxis';
import { buildGizmoArrows, getWorldPerPixel, type GizmoArrow } from './objectGizmo';
import { isHighContrast, paintSelection, readAccent } from './selectionPaint';
import { getAreaCentre } from './areaEdits';
import { AREA_COLOUR, HALO, paintLabel } from './editPaint';
import { MARKER_RADIUS, MIN_RING_PIXELS, buildGroundArc, buildGroundRing, formatTurn, getRotationRing } from './selectionShapes';
import type { HeightsView } from './protocol';
import { state } from './state';
import type { ReliefSurface } from './state';

export interface ToolPainter {
  paint(context: CanvasRenderingContext2D): void;
  hoveredArea(): number | undefined;
  isAreaToolActive(): boolean;
  paintGround?(context: CanvasRenderingContext2D, scale: number): void;
}

let toolPainter: ToolPainter | undefined;

export const setToolPainter = (painter: ToolPainter): void => {
  toolPainter = painter;
};

export const buildRelief = (heights: HeightsView): ReliefSurface => {
  const { width, height } = heights;
  const { pixels, low, high } = shadeRelief(heights);
  const image = new ImageData(width, height);
  const surface = document.createElement('canvas');

  image.data.set(pixels);
  surface.width = width;
  surface.height = height;
  surface.getContext('2d')!.putImageData(image, 0, 0);
  return { surface, low, high };
};

export const project = (x: number, y: number): [number, number] =>
  projectToCanvas(state.heights!, canvas, x, y);

export const unproject = (px: number, py: number): [number, number] =>
  unprojectFromCanvas(state.heights!, canvas, px, py);

const drawBoundary = (heights: HeightsView) => {
  context.strokeStyle = 'rgba(255, 220, 80, 0.9)';
  context.setLineDash([6, 4]);
  for (const [bx, by] of heights.boundaries) {
    const [left, bottom] = project(0, 0);
    const [right, top] = project(bx * 10, by * 10);

    context.strokeRect(left, top, right - left, bottom - top);
  }
  context.setLineDash([]);
};

const HATCH_PIXELS = 12;

let hatch: CanvasPattern | null | undefined;

const getHatch = (): CanvasPattern | string => {
  if (hatch === undefined) {
    const tile = document.createElement('canvas');
    const paint = tile.getContext('2d');

    tile.width = HATCH_PIXELS;
    tile.height = HATCH_PIXELS;
    if (paint) {
      paint.fillStyle = 'rgba(208, 64, 224, 0.15)';
      paint.fillRect(0, 0, HATCH_PIXELS, HATCH_PIXELS);
      paint.strokeStyle = 'rgba(208, 64, 224, 0.45)';
      paint.lineWidth = HATCH_PIXELS / 2 - 1;
      paint.beginPath();
      for (const offset of [-HATCH_PIXELS, 0, HATCH_PIXELS]) {
        paint.moveTo(offset, HATCH_PIXELS);
        paint.lineTo(offset + HATCH_PIXELS, 0);
      }
      paint.stroke();
    }
    hatch = paint ? context.createPattern(tile, 'repeat') : null;
  }
  return hatch ?? 'rgba(208, 64, 224, 0.3)';
};

const drawAreas = () => {
  const hovered = toolPainter?.hoveredArea();
  const isContrast = isHighContrast();

  context.save();
  context.font = '11px sans-serif';
  for (const [areaIndex, area] of state.map.triggerAreas.entries()) {
    if (!area.points.length || state.hideLockIndex.hiddenAreas.has(areaIndex)) {
      continue;
    }
    context.beginPath();
    area.points.forEach(([x, y], index) => {
      const [px, py] = project(x, y);

      if (index) {
        context.lineTo(px, py);
      } else {
        context.moveTo(px, py);
      }
    });
    context.closePath();

    const chosen = state.selection.has(toAreaId(areaIndex));
    const isHovered = hovered === areaIndex;

    if (chosen || (isHovered && !isContrast)) {
      context.fillStyle = chosen ? getHatch() : 'rgba(208, 64, 224, 0.1)';
      context.fill();
    }

    const width = (isContrast ? 3 : 2) + (chosen || isHovered ? 1 : 0);

    context.strokeStyle = chosen ? (isContrast ? '#000000' : 'rgba(0, 0, 0, 0.85)') : HALO;
    context.lineWidth = width + (chosen ? 4 : 2);
    context.stroke();
    context.strokeStyle = chosen ? (isContrast ? readAccent() : '#ffffff') : AREA_COLOUR;
    context.lineWidth = width;
    context.stroke();
    if (chosen && !toolPainter?.isAreaToolActive()) {
      context.fillStyle = '#ffffff';
      for (const [x, y] of area.points) {
        const [vx, vy] = project(x, y);

        context.fillRect(vx - 3, vy - 3, 6, 6);
      }
    }

    const mode = state.areaNames;

    if (mode === 'all' || chosen || (mode === 'hovered' && isHovered)) {
      const [cx, cy] = getAreaCentre(area.points);

      paintLabel(context, area.name, project(cx, cy));
    }
  }
  context.restore();
};

const drawLinks = () => {
  const ids = waypointsById(state.map.objects);

  for (const link of state.map.waypointLinks) {
    const from = ids.get(link.from);
    const to = ids.get(link.to);

    if (!from || !to) {
      continue;
    }
    const [ax, ay] = project(from.x, from.y);
    const [bx, by] = project(to.x, to.y);
    const hot = state.selection.has(toObjectId(from.index)) || state.selection.has(toObjectId(to.index));

    context.strokeStyle = hot ? '#ffd23f' : 'rgba(63, 169, 255, 0.55)';
    context.fillStyle = context.strokeStyle;
    context.lineWidth = hot ? 2 : 1;
    context.beginPath();
    context.moveTo(ax, ay);
    context.lineTo(bx, by);
    context.stroke();
    const angle = Math.atan2(by - ay, bx - ax);
    const mx = (ax + bx) / 2;
    const my = (ay + by) / 2;

    context.beginPath();
    context.moveTo(mx + Math.cos(angle) * 6, my + Math.sin(angle) * 6);
    context.lineTo(
      mx + Math.cos(angle + 2.5) * 5,
      my + Math.sin(angle + 2.5) * 5,
    );
    context.lineTo(
      mx + Math.cos(angle - 2.5) * 5,
      my + Math.sin(angle - 2.5) * 5,
    );
    context.fill();
    context.lineWidth = 1;
  }
};

const drawObjects = () => {
  for (const object of state.map.objects) {
    if (state.hideLockIndex.hiddenObjects.has(object.index)) {
      continue;
    }

    const waypoint = isWaypoint(object);
    const start = waypoint && isStart(object);

    if (
      start
        ? !state.layers.starts
        : waypoint
          ? !state.layers.waypoints
          : !state.layers.objects
    ) {
      continue;
    }
    const [px, py] = project(object.x, object.y);
    const selected = state.selection.has(toObjectId(object.index));

    context.fillStyle = selected
      ? '#ff4040'
      : start
        ? '#ff8c1a'
        : waypoint
          ? '#3fa9ff'
          : 'rgba(30, 30, 30, 0.75)';
    const radius = selected ? 5 : start ? 5 : waypoint ? 2.5 : 2;

    context.beginPath();
    context.arc(px, py, radius, 0, Math.PI * 2);
    context.fill();
    if (start) {
      context.font = '11px sans-serif';
      context.fillStyle = '#fff';
      context.strokeStyle = '#000';
      context.lineWidth = 3;
      const label = getObjectName(object).replace(/^Player_(\d+)_Start$/i, 'P$1');

      context.strokeText(label, px + 6, py + 4);
      context.fillText(label, px + 6, py + 4);
      context.lineWidth = 1;
    }
  }
};

const FLAT = () => 0;

export const getRing2d = ():
  | { centre: [number, number]; radius: number; facing: number; indexes: number[] }
  | undefined => {
  if (!state.heights || state.readOnly || state.mode) {
    return undefined;
  }

  const indexes = listMovable(state.map.objects, listSelected(state.selection, 'object'));
  const ring = getRotationRing(indexes.map((index) => ({ ...state.map.objects[index], radius: MARKER_RADIUS })));

  if (!ring) {
    return undefined;
  }

  const [ax] = project(ring.centre[0], ring.centre[1]);
  const [bx] = project(ring.centre[0] + ring.radius, ring.centre[1]);
  const pixels = Math.abs(bx - ax);
  const last = getLastSelected(state.selection, 'object');

  return {
    centre: ring.centre,
    radius: pixels > 0 && pixels < MIN_RING_PIXELS ? (ring.radius * MIN_RING_PIXELS) / pixels : ring.radius,
    facing: last !== undefined && state.map.objects[last] ? state.map.objects[last].angle : 0,
    indexes,
  };
};

const projectFlat = ([x, y]: readonly number[]) => project(x, y);

export const getArrows2d = (): GizmoArrow[] => {
  const ring = getRing2d();
  const anchor: [number, number, number] | undefined = ring && [ring.centre[0], ring.centre[1], 0];
  const worldPerPixel = anchor && getWorldPerPixel(anchor, projectFlat);

  return anchor && worldPerPixel ? buildGizmoArrows(anchor, worldPerPixel, projectFlat) : [];
};

const drawRing = () => {
  const drag = state.drag?.kind === 'ring' ? state.drag : undefined;
  const ring = getRing2d();

  if (!ring) {
    return;
  }

  const moving = state.drag?.kind === 'objects' && state.drag.isArrow ? state.drag.shownAxis : undefined;
  const arrows = drag ? [] : getArrows2d().map((arrow) => ({ ...arrow, isHot: state.drag ? arrow.axis === moving : arrow.axis === state.hotHandle }));

  const centre = drag?.centre ?? ring.centre;
  const radius = drag?.radius ?? ring.radius;
  const knob: [number, number, number] = [centre[0] + Math.cos(ring.facing) * radius, centre[1] + Math.sin(ring.facing) * radius, 0];

  paintSelection(
    context,
    {
      selected: [],
      ring: {
        ring: buildGroundRing(centre, radius, FLAT),
        knob,
        isHot: !!drag || (!state.drag && state.hotHandle === 'ring'),
        ...(drag?.moved
          ? { arc: buildGroundArc(centre, radius, ring.facing - drag.shownTurn, drag.shownTurn, FLAT), label: formatTurn(drag.shownTurn), labelAt: knob }
          : {}),
      },
      arrows,
    },
    projectFlat,
  );
};

const drawAxisGuide = () => {
  const drag = state.drag?.kind === 'objects' && state.drag.moved ? state.drag : undefined;
  const pressed = drag && state.map.objects[drag.indexes.find((index) => toObjectId(index) === drag.clicked) ?? drag.indexes[0]];
  const line = drag && pressed && drag.shownAxis !== 'height' ? buildAxisGuide([pressed.x, pressed.y, 0], drag.shownAxis, FLAT) : undefined;

  if (drag && line) {
    paintSelection(context, { selected: [], guide: { line, label: drag.shownAxis.toUpperCase() } }, ([x, y]) => project(x, y));
  }
};

export const draw = (): void => {
  const heights = state.heights;
  const relief = state.relief;

  if (!heights || !relief) {
    context.clearRect(0, 0, canvas.width, canvas.height);
    return;
  }
  const bounds = canvas.parentElement!.getBoundingClientRect();
  const scale = Math.max(
    0.1,
    Math.min(
      (bounds.width - 4) / heights.width,
      (bounds.height - 4) / heights.height,
    ),
  );

  const width = Math.round(heights.width * scale);
  const height = Math.round(heights.height * scale);

  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  } else {
    context.clearRect(0, 0, width, height);
  }
  context.imageSmoothingEnabled = true;
  context.drawImage(relief.surface, 0, 0, canvas.width, canvas.height);
  toolPainter?.paintGround?.(context, canvas.width / heights.width);
  if (state.layers.boundary) {
    drawBoundary(heights);
  }
  if (state.layers.areas) {
    drawAreas();
  }
  if (state.layers.links && state.layers.waypoints) {
    drawLinks();
  }
  drawObjects();
  drawRing();
  drawAxisGuide();
  toolPainter?.paint(context);
  if (state.drag?.kind === 'box' && state.drag.moved) {
    drawBox(state.drag.from, state.drag.to);
  }
};

const drawBox = ([ax, ay]: [number, number], [bx, by]: [number, number]) => {
  const colour = getComputedStyle(document.body).getPropertyValue('--vscode-focusBorder').trim() || '#3794ff';

  context.save();
  context.strokeStyle = colour;
  context.fillStyle = colour;
  context.globalAlpha = 0.15;
  context.fillRect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay));
  context.globalAlpha = 1;
  context.strokeRect(Math.min(ax, bx) + 0.5, Math.min(ay, by) + 0.5, Math.abs(bx - ax), Math.abs(by - ay));
  context.restore();
};
