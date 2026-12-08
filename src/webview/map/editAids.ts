import { subdividePolyline } from '../../game/terrain/drapedLines';
import { getSurfaceHeight } from '../../game/terrain/terrainSurface';
import { showNotice } from '../shared/noticeBar';
import { element } from '../shared/element';
import { isOnMap } from './areaEdits';
import type { MapExtent } from './areaEdits';
import { getEditAidKeyAction } from './editAidKeys';
import { labelCut } from './editLabels';
import { getGridStep, listGridLines } from './gridLines';
import { buildPasteBatch, copyToClipboard, formatClipboard, listPasteLinks, listPastePoints, parseClipboard, placeClipboardPoint } from './mapClipboard';
import type { MapClipboard } from './mapClipboard';
import { isTyping } from './mapKeys';
import { formatCount, listSelected } from './mapSelection';
import { formatMeasurement, measure } from './measure';
import { READ_ONLY_NOTICE, vscode } from './messaging';
import { deleteSelectedWhere, sendAdditions } from './objectEdits';
import { state } from './state';
import { announce } from './statusRegion';
import type { TerrainScene } from './terrainScene';
import { l10n } from '../../core/l10n';

export interface EditAidsHost {
  stage: HTMLElement;
  getScene(): TerrainScene | undefined;
  isView(target: EventTarget | null): boolean;
  toWorld(clientX: number, clientY: number): [number, number] | undefined;
  isSelectTool(): boolean;
  getGrid(): number;
  isSnapping(isCtrl: boolean): boolean;
  getExtent(): MapExtent;
  getViewCentre(): [number, number];
  redraw(): void;
  showHint(hint: string | undefined): void;
  onChange(): void;
}

export interface AidCanvas {
  context: CanvasRenderingContext2D;
  project(x: number, y: number): [number, number] | undefined;
  extent: MapExtent;
  pixelsPerUnit: number;
  isDraped: boolean;
}

export interface EditAids {
  readonly isGridOn: boolean;
  readonly isMeasuring: boolean;
  isPasting(): boolean;
  toggleGrid(): void;
  toggleMeasure(): void;
  copy(): boolean;
  cut(): boolean;
  paste(): void;
  receiveClipboard(text: string): void;
  stop(): boolean;
  paint(canvas: AidCanvas): void;
  attach(scene: TerrainScene): void;
  detach(): void;
}

const GRID_COLOUR = 'rgba(255, 255, 255, 0.22)';
const GHOST_COLOUR = '#7fe07f';
const MEASURE_COLOUR = '#ffd23f';

const DRAPE_STEP = 10;

const groundHeight = (x: number, y: number): number =>
  (state.heights && getSurfaceHeight({ ...state.heights, verticalScale: state.terrain?.verticalScale ?? 0.0390625 }, x, y)) || 0;

const strokeGround = (canvas: AidCanvas, points: readonly (readonly [number, number])[], step: number) => {
  const { context } = canvas;
  const path = canvas.isDraped ? subdividePolyline(points, false, Math.max(DRAPE_STEP, step)) : points;
  let isDown = false;

  context.beginPath();
  for (const [x, y] of path) {
    const at = canvas.project(x, y);

    if (!at) {
      isDown = false;
    } else if (isDown) {
      context.lineTo(at[0], at[1]);
    } else {
      context.moveTo(at[0], at[1]);
      isDown = true;
    }
  }
  context.stroke();
};

const paintText = (context: CanvasRenderingContext2D, text: string, [x, y]: [number, number]) => {
  context.save();
  context.font = '12px sans-serif';
  context.lineWidth = 3;
  context.strokeStyle = 'rgba(0, 0, 0, 0.85)';
  context.fillStyle = '#fff';
  context.strokeText(text, x + 8, y - 8);
  context.fillText(text, x + 8, y - 8);
  context.restore();
};

export const createEditAids = (host: EditAidsHost): EditAids => {
  let isGridOn = false;
  let isMeasuring = false;
  let measurement: { from: [number, number]; to: [number, number]; pointer: number | undefined } | undefined;
  let pasting: { clipboard: MapClipboard; turn: number; at: [number, number] | undefined } | undefined;
  let copied: MapClipboard | undefined;
  let scene: TerrainScene | undefined;
  let overlay: HTMLCanvasElement | undefined;
  let removePass: (() => void) | undefined;

  const describePaste = (clipboard: MapClipboard) =>
    l10n.t('Click to place {0}{1} · Q / E turn · Shift keeps pasting · Esc stops', formatCount(clipboard.objects.length, 'object'), clipboard.areas.length ? l10n.t(' and {0}', formatCount(clipboard.areas.length, 'area')) : '');

  const showHint = () =>
    host.showHint(
      pasting
        ? describePaste(pasting.clipboard)
        : isMeasuring
          ? measurement
            ? formatMeasurement(measure(measurement.from, measurement.to, groundHeight))
            : l10n.t('Drag to measure the distance, height difference and slope · M or Esc stops')
          : undefined,
    );

  const copySelection = (): MapClipboard | undefined =>
    copyToClipboard(
      state.map.objects,
      state.map.triggerAreas,
      state.map.waypointLinks,
      listSelected(state.selection, 'object'),
      listSelected(state.selection, 'area'),
    );

  const announceCopied = (isCut: boolean, clipboard: MapClipboard) => {
    const objects = formatCount(clipboard.objects.length, 'object');
    const things = clipboard.areas.length ? l10n.t('{0} and {1}', objects, formatCount(clipboard.areas.length, 'area')) : objects;

    announce(isCut ? l10n.t('Cut {0}', things) : l10n.t('Copied {0}', things));
  };

  const startPaste = (clipboard: MapClipboard) => {
    if (state.readOnly) {
      showNotice(READ_ONLY_NOTICE);
      return;
    }
    stopMeasure();
    pasting = { clipboard, turn: 0, at: undefined };
    showHint();
    host.redraw();
  };

  const stopPaste = () => {
    pasting = undefined;
    showHint();
    host.redraw();
  };

  const stopMeasure = () => {
    if (isMeasuring) {
      isMeasuring = false;
      measurement = undefined;
      host.onChange();
      showHint();
      host.redraw();
    }
  };

  const placePaste = (isKept: boolean, isCtrl: boolean) => {
    if (!pasting) {
      return;
    }

    const grid = host.getGrid();
    const raw = pasting.at ?? host.getViewCentre();
    const at: [number, number] = host.isSnapping(isCtrl) ? [Math.round(raw[0] / grid) * grid, Math.round(raw[1] / grid) * grid] : raw;
    const batch = buildPasteBatch(pasting.clipboard, state.map, at, pasting.turn, host.getExtent());

    if ('notice' in batch) {
      showNotice(batch.notice);
      return;
    }
    sendAdditions(batch, batch.count);
    announce(batch.label);
    if (batch.note) {
      showNotice(batch.note);
    }
    if (!isKept) {
      stopPaste();
    }
  };

  const takeText = (text: string): MapClipboard | undefined => {
    const parsed = parseClipboard(text);

    if (!parsed && text.trim()) {
      showNotice(l10n.t('The clipboard holds no objects, waypoints or areas of a map'));
      return undefined;
    }
    return parsed ?? copied;
  };

  const isClipboardTarget = () => host.isSelectTool() && !isTyping();

  const keepCopy = (clipboard: MapClipboard): string => {
    const text = formatClipboard(clipboard);

    copied = clipboard;
    vscode.postMessage({ kind: 'writeClipboard', text });
    return text;
  };

  document.addEventListener('copy', (event) => {
    const clipboard = isClipboardTarget() ? copySelection() : undefined;

    if (!clipboard) {
      return;
    }
    event.clipboardData?.setData('text/plain', keepCopy(clipboard));
    event.preventDefault();
    announceCopied(false, clipboard);
  });
  document.addEventListener('cut', (event) => {
    if (!isClipboardTarget() || !state.selection.size) {
      return;
    }
    event.preventDefault();

    const clipboard = copySelection();

    if (!clipboard) {
      return;
    }
    if (state.readOnly) {
      showNotice(READ_ONLY_NOTICE);
      return;
    }
    event.clipboardData?.setData('text/plain', keepCopy(clipboard));
    deleteSelectedWhere(() => true, labelCut);
    announceCopied(true, clipboard);
  });
  document.addEventListener('paste', (event) => {
    if (!isClipboardTarget()) {
      return;
    }
    event.preventDefault();

    const clipboard = parseClipboard(event.clipboardData?.getData('text/plain') ?? '');

    if (clipboard) {
      startPaste(clipboard);
    } else {
      aids.paste();
    }
  });

  window.addEventListener(
    'keydown',
    (event) => {
      if (isTyping()) {
        return;
      }

      const action = getEditAidKeyAction(event, !!pasting, isMeasuring);

      if (!action) {
        return;
      }
      if (action.kind === 'grid') {
        aids.toggleGrid();
      } else if (action.kind === 'measure') {
        if (!host.isSelectTool()) {
          return;
        }
        aids.toggleMeasure();
      } else if (action.kind === 'turnPaste' && pasting) {
        pasting.turn += action.turn;
        host.redraw();
      } else if (action.kind === 'placePaste') {
        placePaste(event.shiftKey, false);
      } else {
        aids.stop();
      }
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );

  host.stage.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== 0 || event.altKey || !host.isView(event.target) || (!pasting && !isMeasuring)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();

      const at = host.toWorld(event.clientX, event.clientY);

      if (pasting) {
        if (at) {
          pasting.at = at;
          placePaste(event.shiftKey, event.ctrlKey || event.metaKey);
        }
        return;
      }
      if (at) {
        (event.target as Element).setPointerCapture?.(event.pointerId);
        measurement = { from: at, to: at, pointer: event.pointerId };
        showHint();
        host.redraw();
      }
    },
    true,
  );
  host.stage.addEventListener(
    'pointermove',
    (event) => {
      if (pasting && host.isView(event.target)) {
        pasting.at = host.toWorld(event.clientX, event.clientY) ?? pasting.at;
        host.redraw();
      } else if (measurement && measurement.pointer === event.pointerId) {
        measurement.to = host.toWorld(event.clientX, event.clientY) ?? measurement.to;
        event.stopPropagation();
        showHint();
        host.redraw();
      }
    },
    true,
  );
  host.stage.addEventListener(
    'pointerup',
    (event) => {
      if (measurement && measurement.pointer === event.pointerId) {
        measurement.pointer = undefined;
        event.stopPropagation();
        announce(formatMeasurement(measure(measurement.from, measurement.to, groundHeight)));
      } else if ((pasting || isMeasuring) && event.button === 0 && host.isView(event.target)) {
        event.stopPropagation();
      }
    },
    true,
  );

  const paintGrid = (canvas: AidCanvas) => {
    const step = getGridStep(host.getGrid(), canvas.pixelsPerUnit);

    canvas.context.save();
    canvas.context.strokeStyle = GRID_COLOUR;
    canvas.context.lineWidth = 1;
    for (const line of listGridLines(canvas.extent, step)) {
      strokeGround(canvas, line, step / 4);
    }
    canvas.context.restore();
  };

  const paintPaste = (canvas: AidCanvas) => {
    if (!pasting?.at) {
      return;
    }

    const { clipboard, at, turn } = pasting;
    const { context } = canvas;
    const isFitting = isOnMap(listPastePoints(clipboard, at, turn), host.getExtent());

    context.save();
    context.strokeStyle = isFitting ? GHOST_COLOUR : '#f14c4c';
    context.fillStyle = context.strokeStyle;
    context.lineWidth = 1.5;
    context.setLineDash([5, 4]);
    for (const area of clipboard.areas) {
      const points = area.points.map((point) => placeClipboardPoint(point, at, turn));

      strokeGround(canvas, points.length > 2 ? [...points, points[0]] : points, DRAPE_STEP);
    }
    for (const [from, to] of listPasteLinks(clipboard, at, turn)) {
      strokeGround(canvas, [from, to], DRAPE_STEP);
    }
    context.setLineDash([]);
    context.globalAlpha = 0.85;
    for (const object of clipboard.objects) {
      const [x, y] = placeClipboardPoint([object.dx, object.dy], at, turn);
      const point = canvas.project(x, y);

      if (point) {
        context.beginPath();
        context.arc(point[0], point[1], 4, 0, Math.PI * 2);
        context.fill();
      }
    }
    context.restore();

    const label = canvas.project(at[0], at[1]);

    if (label) {
      paintText(context, l10n.t('{0} to paste', clipboard.objects.length + clipboard.areas.length), label);
    }
  };

  const paintMeasurement = (canvas: AidCanvas) => {
    if (!measurement) {
      return;
    }

    const { context } = canvas;
    const { from, to } = measurement;

    context.save();
    context.strokeStyle = MEASURE_COLOUR;
    context.fillStyle = MEASURE_COLOUR;
    context.lineWidth = 2;
    strokeGround(canvas, [from, to], DRAPE_STEP);
    for (const [x, y] of [from, to]) {
      const point = canvas.project(x, y);

      if (point) {
        context.beginPath();
        context.arc(point[0], point[1], 4, 0, Math.PI * 2);
        context.fill();
      }
    }
    context.restore();

    const end = canvas.project(to[0], to[1]);

    if (end) {
      paintText(context, formatMeasurement(measure(from, to, groundHeight)), end);
    }
  };

  const paint3d = (viewProjection: Float32Array) => {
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
    if (!isGridOn && !pasting && !measurement) {
      return;
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);

    const m = viewProjection;
    const cssWidth = width / ratio;
    const cssHeight = height / ratio;
    const shown = scene;
    const project = (x: number, y: number): [number, number] | undefined => {
      const z = shown.getGroundPoint(x, y)[2] + 0.5;
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];

      if (w <= 0.001) {
        return undefined;
      }
      return [
        (((m[0] * x + m[4] * y + m[8] * z + m[12]) / w + 1) / 2) * cssWidth,
        ((1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w) / 2) * cssHeight,
      ];
    };
    const view = shown.getView();
    const [fx, fy] = view.focus;
    const near = project(fx, fy);
    const far = project(fx + 100, fy);
    const reach = Math.max(view.distance * 2, 200);
    const [minX, minY, maxX, maxY] = host.getExtent();

    aids.paint({
      context,
      project,
      extent: [Math.max(minX, fx - reach), Math.max(minY, fy - reach), Math.min(maxX, fx + reach), Math.min(maxY, fy + reach)],
      pixelsPerUnit: near && far ? Math.hypot(far[0] - near[0], far[1] - near[1]) / 100 : 0,
      isDraped: true,
    });
  };

  const aids: EditAids = {
    get isGridOn() {
      return isGridOn;
    },
    get isMeasuring() {
      return isMeasuring;
    },
    isPasting: () => !!pasting,
    toggleGrid() {
      isGridOn = !isGridOn;
      announce(l10n.t('Grid {0}', isGridOn ? 'on' : 'off'));
      host.onChange();
      host.redraw();
    },
    toggleMeasure() {
      if (isMeasuring) {
        stopMeasure();
        return;
      }
      if (pasting) {
        stopPaste();
      }
      isMeasuring = true;
      host.onChange();
      showHint();
    },
    copy() {
      const clipboard = copySelection();

      if (!clipboard) {
        return false;
      }
      keepCopy(clipboard);
      announceCopied(false, clipboard);
      return true;
    },
    cut() {
      if (state.readOnly) {
        showNotice(READ_ONLY_NOTICE);
        return false;
      }
      if (!aids.copy()) {
        return false;
      }
      return deleteSelectedWhere(() => true, labelCut);
    },
    paste() {
      vscode.postMessage({ kind: 'readClipboard' });
    },
    receiveClipboard(text) {
      const clipboard = takeText(text);

      if (clipboard) {
        startPaste(clipboard);
      } else if (!text.trim()) {
        showNotice(l10n.t('Nothing copied to paste'));
      }
    },
    stop() {
      if (pasting) {
        stopPaste();
        return true;
      }
      if (isMeasuring) {
        stopMeasure();
        return true;
      }
      return false;
    },
    paint(canvas) {
      if (isGridOn) {
        paintGrid(canvas);
      }
      paintMeasurement(canvas);
      paintPaste(canvas);
    },
    attach(next) {
      aids.detach();
      scene = next;
      overlay = element('canvas', undefined, 'edit-overlay');
      overlay.setAttribute('aria-hidden', 'true');
      next.canvas.after(overlay);
      removePass = next.addPass({
        drawTransparent(frame) {
          if (!frame.isMirror) {
            paint3d(frame.viewProjection);
          }
        },
      });
    },
    detach() {
      removePass?.();
      removePass = undefined;
      overlay?.remove();
      overlay = undefined;
      scene = undefined;
    },
  };

  return aids;
};

