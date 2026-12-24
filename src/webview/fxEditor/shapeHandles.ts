import { l10n } from '../../core/l10n';
import type { Vec3 } from '../../formats/particles/particleDef';
import type { EffectField, EffectModule } from '../../game/fx/composedEffect';
import { element } from '../shared/element';
import { followPointer } from '../shared/followPointer';
import { dragHandle, listShapeHandles, listVelocityHandles, projectPoint, spreadPoints } from '../shared/volumeHandles';
import type { VolumeHandle } from '../shared/volumeHandles';
import type { createViewer } from '../shared/viewer/createViewer';
import { formatFieldNumber } from './chooseFieldControl';
import { findSelectedShape } from './emitterShapes';
import { edit, findDefinition } from './page';
import { dropScheduledPreview, endPreview, schedulePreview } from './schedulePreview';

const RADIUS = 6;
const GAP = 2 * RADIUS + 2;
const SHAPE_COLOUR = '#ffcc33';
const SPEED_COLOUR = '#7dff8a';

interface PlacedHandle {
  handle: VolumeHandle;
  definition: string;
  origin: Vec3;
  module: EffectModule;
  field: EffectField;
  at: [number, number];
}

type Viewer = ReturnType<typeof createViewer>;

let viewer: Viewer;
let overlay: HTMLCanvasElement;
let showInInspector: (place: { definition: string; block: number }, field: EffectField, value: string) => void = () => {};

export const followShapeDrags = (show: typeof showInInspector): void => {
  showInInspector = show;
};

let dragged: { placed: PlacedHandle; values: number[] } | undefined;

const findField = (modules: readonly EffectModule[], handle: VolumeHandle) => {
  const slot = handle.kind === 'speed' ? 'emissionvelocity' : 'emissionvolume';
  const module = modules.find((each) => each.slot.toLowerCase() === slot) ?? modules.find((each) => each.slot.toLowerCase() === 'emitter');
  const field = module?.fields.find((each) => handle.names.some((name) => name.toLowerCase() === each.name.toLowerCase()));

  return module && field ? { module, field } : undefined;
};

const listPlaced = (): PlacedHandle[] => {
  const shape = findSelectedShape();
  const definition = findDefinition(shape?.definition);

  if (!shape || !definition || definition.form === 'flat') {
    return [];
  }

  const { matrix } = viewer.getCamera();
  const { clientWidth: width, clientHeight: height } = viewer.canvas;
  const project = (p: Vec3) => projectPoint(matrix, [p[0] + shape.origin[0], p[1] + shape.origin[1], p[2] + shape.origin[2]], width, height);
  const found = [...listShapeHandles(shape.def.volume), ...listVelocityHandles(shape.def)].flatMap((handle) => {
    const at = project(handle.at);
    const field = findField(definition.modules, handle);

    if (!at || !field) {
      return [];
    }

    const next = handle.axis && project([handle.at[0] + handle.axis[0], handle.at[1] + handle.axis[1], handle.at[2] + handle.axis[2]]);
    const way: [number, number] = next ? [next[0] - at[0], next[1] - at[1]] : [1, 1];

    return [{ handle, at, way, ...field }];
  });
  const spread = spreadPoints(found, GAP);

  return found.map(({ handle, module, field }, index) => ({
    handle,
    module,
    field,
    at: spread[index],
    definition: shape.definition,
    origin: shape.origin,
  }));
};

export const drawShapeHandles = (): void => {
  const ratio = window.devicePixelRatio || 1;
  const { clientWidth: width, clientHeight: height } = viewer.canvas;

  if (overlay.width !== Math.round(width * ratio) || overlay.height !== Math.round(height * ratio)) {
    overlay.width = Math.round(width * ratio);
    overlay.height = Math.round(height * ratio);
  }

  const context = overlay.getContext('2d')!;
  const placed = listPlaced();
  const { matrix } = viewer.getCamera();

  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  context.font = '10px sans-serif';
  context.lineWidth = 1;

  for (const { handle, origin, at } of placed) {
    if (handle.kind !== 'speed') {
      continue;
    }

    const base = projectPoint(
      matrix,
      [0, 1, 2].map((each) => origin[each] + handle.at[each] - handle.axis![each] * (handle.values[handle.part] / handle.factor)) as Vec3,
      width,
      height,
    );

    if (base) {
      context.strokeStyle = SPEED_COLOUR;
      context.beginPath();
      context.moveTo(base[0], base[1]);
      context.lineTo(at[0], at[1]);
      context.stroke();
    }
  }

  const labelled = new Set<string>();

  for (const { handle, at } of placed) {
    const isDragged = dragged?.placed.handle.id === handle.id;

    context.fillStyle = isDragged ? '#fff' : handle.kind === 'speed' ? SPEED_COLOUR : SHAPE_COLOUR;
    context.strokeStyle = '#000';
    context.beginPath();
    if (handle.kind === 'size') {
      context.rect(at[0] - RADIUS * 0.7, at[1] - RADIUS * 0.7, RADIUS * 1.4, RADIUS * 1.4);
    } else {
      context.arc(at[0], at[1], handle.kind === 'speed' ? RADIUS - 2 : RADIUS, 0, Math.PI * 2);
    }
    context.fill();
    context.stroke();
    if (!labelled.has(handle.label) || isDragged) {
      labelled.add(handle.label);
      context.fillStyle = handle.kind === 'speed' ? SPEED_COLOUR : SHAPE_COLOUR;
      context.strokeStyle = '#000';
      context.lineWidth = 3;
      const text = isDragged ? `${handle.label} ${dragged!.values.map(formatFieldNumber).join(' ')}` : handle.label;

      context.strokeText(text, at[0] + 9, at[1] - 6);
      context.fillText(text, at[0] + 9, at[1] - 6);
      context.lineWidth = 1;
    }
  }
};

const writeValue = ({ format }: VolumeHandle, values: number[]): string => {
  const numbers = values.map(formatFieldNumber);

  return format === 'coord' ? numbers.map((each, at) => `${'XYZ'[at]}:${each}`).join(' ') : numbers.join(' ');
};

const startDrag = (placed: PlacedHandle, event: PointerEvent) => {
  const { handle, origin, module, field, definition } = placed;
  const { matrix, basis } = viewer.getCamera();
  const { clientWidth: width, clientHeight: height } = viewer.canvas;
  const base: Vec3 = [origin[0] + handle.at[0], origin[1] + handle.at[1], origin[2] + handle.at[2]];
  const from = projectPoint(matrix, base, width, height);
  const along = handle.axis ?? basis.right;
  const to = projectPoint(matrix, [base[0] + along[0], base[1] + along[1], base[2] + along[2]], width, height);

  if (!from || !to) {
    return;
  }

  const step: [number, number] = [to[0] - from[0], to[1] - from[1]];
  const length = Math.max(1e-6, step[0] * step[0] + step[1] * step[1]);
  const start = [event.clientX, event.clientY];
  const written = writeValue(handle, handle.values);
  let value = written;
  let hasPreviewed = false;

  dragged = { placed, values: handle.values };
  followPointer(
    (moved) => {
      const [dx, dy] = [moved.clientX - start[0], moved.clientY - start[1]];
      const distance = handle.axis
        ? (dx * step[0] + dy * step[1]) / length
        : ([0, 1, 2].map((axis) => (basis.right[axis] * dx - basis.up[axis] * dy) / Math.sqrt(length)) as Vec3);
      const values = dragHandle(handle, distance);

      value = writeValue(handle, values);
      dragged = { placed, values };
      hasPreviewed = true;
      schedulePreview({ kind: 'previewField', definition, block: module.line, field: field.name, line: field.line, value });
      showInInspector({ definition, block: module.line }, field, value);
    },
    (_ended, isCancelled) => {
      dragged = undefined;
      if (isCancelled || value === written) {
        if (!hasPreviewed) {
          return;
        }
        endPreview();
        showInInspector({ definition, block: module.line }, field, field.value ?? written);
        return;
      }
      dropScheduledPreview();
      edit({ kind: 'setField', definition, block: module.line, field: field.name, line: field.line, value });
    },
    { element: viewer.canvas, pointerId: event.pointerId },
  );
};

export const createShapeHandles = (shown: Viewer): void => {
  viewer = shown;
  overlay = element('canvas', undefined, 'fx-handles');
  overlay.setAttribute('aria-label', l10n.t('Emitter handles'));
  viewer.stage.append(overlay);
  viewer.canvas.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== 0) {
        return;
      }

      const box = viewer.canvas.getBoundingClientRect();
      const placed = listPlaced().find((each) => Math.hypot(each.at[0] - (event.clientX - box.left), each.at[1] - (event.clientY - box.top)) <= RADIUS + 3);

      if (placed) {
        event.stopImmediatePropagation();
        event.preventDefault();
        startDrag(placed, event);
      }
    },
    { capture: true },
  );
};
