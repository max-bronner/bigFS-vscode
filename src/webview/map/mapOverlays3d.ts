import { buildArrowhead, buildGroundDisc, drapePolyline, listArrowPlaces } from '../../game/terrain/drapedLines';
import { createOverlayPixels, fillPolygon } from '../../game/terrain/groundOverlay';
import type { Vec3 } from '../../game/terrain/terrainLighting';
import { element } from '../shared/element';
import { getAreaCentre } from './areaEdits';
import type { AreaToolPicture } from './areaTool';
import { AREA_COLOUR, BOUNDARY_COLOUR, WAYPOINT_COLOUR, paintAreaTool, paintLabel, paintLinkDrag, toRgb, type TraceLine } from './editPaint';
import { formatWaypointLabel, getObjectName, isStart, isWaypoint } from './mapModel';
import { listSelected, toObjectId } from './mapSelection';
import type { MapToolId } from './mapTools';
import { createOverlayPass } from './overlayPass';
import type { OverlayLine, OverlayPicture, OverlayShape } from './overlayPass';
import { isHighContrast, readAccent } from './selectionPaint';
import { isBehindGround } from './selectionShapes';
import { state } from './state';
import type { AreaNameMode } from './state';
import { MARKER_HEIGHT } from './terrainScene';
import type { TerrainScene } from './terrainScene';
import type { ToolViewport } from './toolViewport';
import { START_RADIUS } from './toolViewport';
import type { WaypointToolPicture } from './waypointTool';
import { buildLinkToggle, getStartColour, getStartPlayer, listDrawnLinks } from './waypointEdits';

export const NAMES_DISTANCE = 400;
const DIAMOND_SIZE = 10;
const ARROW_SIZE = 14;
const ARROW_INSET = 4;
const BEHIND_ALPHA = 0.25;
const HOVER_FILL = Math.round(0.2 * 255);
const SELECTED_FILL = Math.round(0.35 * 255);
const SELECTED_BAND = { cells: 3, alpha: Math.round(0.7 * 255) };
const SELECTED_OUTLINE = '#FFFFFF';
const SELECTED_HALO = { widthAdd: 4, alpha: 0.85 };

export interface MapOverlays3dHost {
  getTool(): MapToolId;
  getAreaPicture(): AreaToolPicture;
  getWaypointPicture(): WaypointToolPicture;
  getSelectHover(): { area: number | undefined; object: number | undefined };
  getAreaNameMode(): AreaNameMode;
  getGroundLayer?(): { pixels: Uint8Array; version: number } | undefined;
  paintTool?(context: CanvasRenderingContext2D, project: (x: number, y: number) => readonly [number, number] | undefined, trace: TraceLine): void;
}

export interface MapOverlays3d {
  attach(scene: TerrainScene): void;
  detach(): void;
  invalidate(): void;
  redraw(): void;
  readonly viewport: ToolViewport | undefined;
}


export const createMapOverlays3d = (host: MapOverlays3dHost, createPass = createOverlayPass): MapOverlays3d => {
  let scene: TerrainScene | undefined;
  let canvas: HTMLCanvasElement | undefined;
  let removePass: (() => void) | undefined;
  let viewport: ToolViewport | undefined;
  let version = 0;
  let fillKey: string | undefined;
  let fillPixels: Uint8Array | undefined;

  const groundHeight = (x: number, y: number) => scene?.getSurfaceHeight(x, y) ?? 0;
  const getFoot = (index: number): Vec3 => {
    const object = state.map.objects[index];

    return [object.x, object.y, groundHeight(object.x, object.y) + object.z];
  };
  const selectedAreas = () => new Set(listSelected(state.selection, 'area'));
  const getHoveredArea = () => (host.getTool() === 'areas' ? host.getAreaPicture().hoveredArea : host.getSelectHover().area);

  const buildPicture = (): OverlayPicture => {
    const ratio = window.devicePixelRatio || 1;
    const isContrast = isHighContrast();
    const width = (isContrast ? 3 : 2) * ratio;
    const lines: OverlayLine[] = [];
    const shapes: OverlayShape[] = [];
    const layers = state.layers;
    const chosen = selectedAreas();
    const hovered = getHoveredArea();

    if (layers.boundary && scene) {
      const [minX, minY, maxX, maxY] = scene.getPlayableArea();

      lines.push({
        points: drapePolyline([[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]], groundHeight, true),
        colour: [...toRgb(BOUNDARY_COLOUR), 1],
        width,
      });
    }
    if (layers.areas) {
      const selectedColour = toRgb(isContrast ? readAccent() : SELECTED_OUTLINE);

      state.map.triggerAreas.forEach((area, index) => {
        if (state.hideLockIndex.hiddenAreas.has(index)) {
          return;
        }

        const points = drapePolyline(area.points, groundHeight, true);

        if (chosen.has(index)) {
          lines.push({
            points,
            colour: [...selectedColour, 1],
            width: width + ratio,
            halo: { widthAdd: SELECTED_HALO.widthAdd * ratio, colour: [0, 0, 0, isContrast ? 1 : SELECTED_HALO.alpha] },
          });
          return;
        }
        lines.push({ points, colour: [...toRgb(AREA_COLOUR), 1], width: hovered === index ? width + ratio : width });
      });
    }
    if (layers.waypoints && layers.links) {
      const colour: [number, number, number, number] = [...toRgb(WAYPOINT_COLOUR), 0.7];

      for (const link of listDrawnLinks(state.map.objects, state.map.waypointLinks)) {
        const ends: [number, number][] = [
          [link.from.x, link.from.y],
          [link.to.x, link.to.y],
        ];

        lines.push({ points: drapePolyline(ends, groundHeight, false), colour, width: Math.max(1.5, width - 0.5 * ratio) });

        const places = [
          ...listArrowPlaces(ends[0], ends[1], { inset: ARROW_INSET }),
          ...(link.isBothWays ? listArrowPlaces(ends[1], ends[0], { inset: ARROW_INSET }) : []),
        ];

        shapes.push({ points: places.flatMap((place) => buildArrowhead(place, ARROW_SIZE, groundHeight)), colour });
      }
    }
    for (const object of state.map.objects) {
      if (!isWaypoint(object)) {
        continue;
      }

      const start = isStart(object);

      if ((start ? !layers.starts : !layers.waypoints) || state.hideLockIndex.hiddenObjects.has(object.index)) {
        continue;
      }

      const foot = getFoot(object.index);

      if (start) {
        const player = getStartPlayer(getObjectName(object)) ?? 1;

        shapes.push({
          points: buildGroundDisc([foot[0], foot[1]], START_RADIUS, groundHeight),
          colour: [...getStartColour(state.map.sides, player), 0.85],
        });
        lines.push({
          points: drapePolyline(buildCircle(foot, START_RADIUS), groundHeight, false),
          colour: [1, 1, 1, 1],
          width: 2 * ratio,
        });
      } else {
        lines.push({
          points: [foot, [foot[0], foot[1], foot[2] + MARKER_HEIGHT]],
          colour: [...toRgb(WAYPOINT_COLOUR), 1],
          width: 1.5 * ratio,
        });
      }
    }
    return { lines, shapes, halo: [0, 0, 0, isContrast ? 1 : 0.6] };
  };

  const updateFills = () => {
    if (!scene) {
      return;
    }

    const isContrast = isHighContrast();
    const chosen = state.layers.areas ? [...selectedAreas()].filter((index) => state.map.triggerAreas[index]) : [];
    const hovered = getHoveredArea();
    const hover = state.layers.areas && !isContrast && hovered !== undefined && !chosen.includes(hovered) ? hovered : undefined;
    const layer = host.getGroundLayer?.();
    const key = `${version}|${chosen.join(',')}|${hover ?? ''}|${layer?.version ?? ''}`;

    if (key === fillKey) {
      return;
    }
    fillKey = key;
    if (!chosen.length && hover === undefined && !layer) {
      scene.setGroundOverlay(undefined);
      return;
    }

    fillPixels ??= createOverlayPixels(scene.overlayGrid);
    if (layer && layer.pixels.length === fillPixels.length) {
      fillPixels.set(layer.pixels);
    } else {
      fillPixels.fill(0);
    }

    const pixels = fillPixels;
    const [r, g, b] = toRgb(AREA_COLOUR).map((channel) => Math.round(channel * 255));

    if (hover !== undefined) {
      fillPolygon(pixels, scene.overlayGrid, state.map.triggerAreas[hover].points, [r, g, b, HOVER_FILL]);
    }
    for (const index of chosen) {
      fillPolygon(pixels, scene.overlayGrid, state.map.triggerAreas[index].points, [r, g, b, SELECTED_FILL], SELECTED_BAND);
    }
    scene.setGroundOverlay(pixels);
  };

  const paint = (viewProjection: Float32Array, eye: Vec3) => {
    if (!canvas || !scene) {
      return;
    }

    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(scene.canvas.clientWidth * ratio);
    const height = Math.round(scene.canvas.clientHeight * ratio);

    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }

    const context = canvas.getContext('2d');

    if (!context) {
      return;
    }
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, width, height);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);

    const m = viewProjection;
    const cssWidth = width / ratio;
    const cssHeight = height / ratio;
    const project = ([x, y, z]: Vec3): [number, number] | undefined => {
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];

      return w <= 0.001
        ? undefined
        : [(((m[0] * x + m[4] * y + m[8] * z + m[12]) / w + 1) / 2) * cssWidth, ((1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w) / 2) * cssHeight];
    };
    const projectGround = (x: number, y: number) => project([x, y, groundHeight(x, y) + 0.5]);
    const layers = state.layers;
    const tool = host.getTool();
    const waypointPicture = host.getWaypointPicture();
    const hoveredObject = tool === 'waypoints' ? waypointPicture.hovered : tool === 'select' ? host.getSelectHover().object : undefined;
    const isNear = scene.getView().distance < NAMES_DISTANCE;

    for (const object of state.map.objects) {
      if (!isWaypoint(object)) {
        continue;
      }

      const start = isStart(object);

      if ((start ? !layers.starts : !layers.waypoints) || state.hideLockIndex.hiddenObjects.has(object.index)) {
        continue;
      }

      const foot = getFoot(object.index);
      const top: Vec3 = start ? [foot[0], foot[1], foot[2] + 1] : [foot[0], foot[1], foot[2] + MARKER_HEIGHT];
      const at = project(top);

      if (!at) {
        continue;
      }
      context.globalAlpha = isBehindGround(eye, top, groundHeight) ? BEHIND_ALPHA : 1;
      if (start) {
        paintLabel(context, `P${getStartPlayer(getObjectName(object)) ?? '?'}`, [at[0], at[1] - 8]);
      } else {
        paintDiamond(context, at, state.selection.has(toObjectId(object.index)));

        const isNamed = isNear || hoveredObject === object.index || state.selection.has(toObjectId(object.index));

        if (isNamed) {
          paintLabel(context, formatWaypointLabel(object), [at[0], at[1] - DIAMOND_SIZE / 2 - 3]);
        }
      }
      context.globalAlpha = 1;
    }
    if (layers.areas) {
      const mode = host.getAreaNameMode();
      const chosen = selectedAreas();
      const hovered = getHoveredArea();

      state.map.triggerAreas.forEach((area, index) => {
        const isNamed = mode === 'all' || chosen.has(index) || (mode === 'hovered' && hovered === index);

        if (!isNamed || !area.points.length || state.hideLockIndex.hiddenAreas.has(index)) {
          return;
        }

        const [x, y] = getAreaCentre(area.points);
        const ground: Vec3 = [x, y, groundHeight(x, y) + 1];
        const at = project(ground);

        if (at) {
          context.globalAlpha = isBehindGround(eye, ground, groundHeight) ? BEHIND_ALPHA : 1;
          paintLabel(context, area.name, [at[0], at[1] - (chosen.has(index) && tool === 'areas' ? 12 : 0)]);
          context.globalAlpha = 1;
        }
      });
    }
    if (tool === 'areas') {
      paintAreaTool(
        context,
        host.getAreaPicture(),
        (index) => state.map.triggerAreas[index]?.points,
        projectGround,
        (points, isClosed) => drapePolyline(points, groundHeight, isClosed).map(project),
      );
    }

    host.paintTool?.(context, projectGround, (points, isClosed) => drapePolyline(points, groundHeight, isClosed).map(project));

    const link = waypointPicture.link;

    if (tool === 'waypoints' && link && state.map.objects[link.from]) {
      const toggle = link.target === undefined ? undefined : buildLinkToggle(state.map.objects, state.map.waypointLinks, link.from, link.target);
      const fromFoot = getFoot(link.from);

      paintLinkDrag(context, project([fromFoot[0], fromFoot[1], fromFoot[2] + MARKER_HEIGHT]), projectGround(link.to[0], link.to[1]), toggle?.label);
    }
  };

  const overlays: MapOverlays3d = {
    get viewport() {
      return viewport;
    },
    attach(next) {
      overlays.detach();
      if (!next.gl) {
        return;
      }
      scene = next;
      canvas = element('canvas', undefined, 'edit-overlay');
      canvas.setAttribute('aria-hidden', 'true');
      next.canvas.after(canvas);

      const pass = createPass(next.gl);
      const shown = next;
      const grid = next.overlayGrid;

      removePass = next.addPass({
        drawTransparent(frame) {
          if (frame.isMirror) {
            return;
          }
          updateFills();
          pass.setPicture(
            `${version}|${JSON.stringify(state.layers)}|${[...selectedAreas()].join(',')}|${getHoveredArea() ?? ''}|${isHighContrast()}|${window.devicePixelRatio}`,
            buildPicture,
          );
          pass.drawTransparent(frame);
          paint(frame.viewProjection, frame.eye);
        },
        dispose: (gl) => pass.dispose(gl),
      });
      viewport = {
        view: '3d',
        element: next.canvas,
        extent: [grid.originX, grid.originY, grid.originX + grid.columns * grid.cellSize, grid.originY + grid.rows * grid.cellSize],
        toClient: (x, y) => shown.projectToClient([x, y, groundHeight(x, y) + 0.5]),
        toWorld(clientX, clientY) {
          const ground = shown.pickGround(clientX, clientY);

          return ground ? [ground[0], ground[1]] : undefined;
        },
        getMarker(index) {
          if (!state.map.objects[index]) {
            return undefined;
          }

          const foot = getFoot(index);

          return { at: shown.projectToClient(foot), top: shown.projectToClient([foot[0], foot[1], foot[2] + MARKER_HEIGHT]) };
        },
        redraw: () => overlays.redraw(),
        invalidate: () => overlays.invalidate(),
      };
      (window as unknown as { __mapEdit?: unknown }).__mapEdit = {
        toClient: viewport.toClient,
        get areas() {
          return state.map.triggerAreas.map((area) => ({ name: area.name, points: area.points }));
        },
        get links() {
          return state.map.waypointLinks;
        },
        get waypoints() {
          return state.map.objects.filter(isWaypoint).map((object) => ({ index: object.index, name: getObjectName(object), x: object.x, y: object.y }));
        },
      };
    },
    detach() {
      removePass?.();
      removePass = undefined;
      canvas?.remove();
      canvas = undefined;
      scene?.setGroundOverlay(undefined);
      scene = undefined;
      delete (window as unknown as { __mapEdit?: unknown }).__mapEdit;
      viewport = undefined;
      fillKey = undefined;
      fillPixels = undefined;
    },
    invalidate() {
      version++;
      scene?.requestFrame();
    },
    redraw() {
      scene?.requestFrame();
    },
  };

  return overlays;
};

const buildCircle = (centre: Vec3, radius: number): [number, number][] =>
  Array.from({ length: 33 }, (_, at) => {
    const angle = (at / 32) * Math.PI * 2;

    return [centre[0] + Math.cos(angle) * radius, centre[1] + Math.sin(angle) * radius];
  });

const paintDiamond = (context: CanvasRenderingContext2D, [x, y]: readonly [number, number], isSelected: boolean) => {
  const half = DIAMOND_SIZE / 2;
  const trace = (reach: number) => {
    context.beginPath();
    context.moveTo(x, y - reach);
    context.lineTo(x + reach, y);
    context.lineTo(x, y + reach);
    context.lineTo(x - reach, y);
    context.closePath();
  };

  trace(half + 1.5);
  context.fillStyle = isHighContrast() ? '#000000' : 'rgba(0, 0, 0, 0.6)';
  context.fill();
  trace(half);
  context.fillStyle = WAYPOINT_COLOUR;
  context.fill();
  if (isSelected) {
    context.strokeStyle = '#ffffff';
    context.lineWidth = 1.5;
    context.stroke();
  }
};
