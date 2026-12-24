import type { NumericField } from '../../formats/particles/particleValueEdits';
import type { ParticleDef, Vec3 } from '../../formats/particles/particleDef';
import { $, library, post, state, viewer, world } from './page';
import { dragHandle, listShapeHandles, projectPoint } from '../shared/volumeHandles';
import type { VolumeHandle } from '../shared/volumeHandles';

interface Handle extends VolumeHandle {
  ids: string[];
}

const { canvas } = viewer;
const overlay = $<HTMLCanvasElement>('handles');
const RADIUS = 6;

const fieldsOf = () => state.scene?.fields ?? [];

const volumeField = (names: readonly string[], part = ''): NumericField | undefined =>
  fieldsOf().find(
    (field) =>
      names.some(
        (name) => name.toLowerCase() === field.keyword.toLowerCase(),
      ) &&
      field.part === part &&
      (!field.module || /^emissionvolume/i.test(field.module)),
  );

const valueOf = (field: NumericField) =>
  state.scene?.values[field.id] ?? field.value;

const listHandles = (def: ParticleDef): Handle[] =>
  listShapeHandles(def.volume).flatMap((handle) => {
    const fields =
      handle.format === 'number'
        ? [volumeField(handle.names)]
        : handle.kind === 'point'
          ? ['X', 'Y', 'Z'].map((part) => volumeField(handle.names, part))
          : [volumeField(handle.names, 'XYZ'[handle.part])];

    if (!fields.every(Boolean)) {
      return [];
    }

    const written = fields.map((field) => valueOf(field!));
    const values = handle.kind === 'size' && handle.format === 'coord' ? handle.values.map((value, part) => (part === handle.part ? written[0] : value)) : written;

    return [{ ...handle, values, ids: fields.map((field) => field!.id) }];
  });

const findTarget = () => {
  const name =
    state.scene?.root?.kind === 'system' ? state.scene.root.name : '';
  const def = library.systems.get(name.toLowerCase());
  const system = world.systems.find(
    (each) => state.roots.includes(each.id) && each.name === def?.name,
  );

  return def && system ? { def, origin: system.origin } : undefined;
};

const project = (matrix: Float32Array, p: Vec3) => projectPoint(matrix, p, canvas.clientWidth, canvas.clientHeight);

const add = (a: Vec3, b: Vec3, scale = 1): Vec3 => [
  a[0] + b[0] * scale,
  a[1] + b[1] * scale,
  a[2] + b[2] * scale,
];

let drag:
  | {
      handle: Handle;
      start: [number, number];
      along: [number, number];
      right?: Vec3;
      up?: Vec3;
      perPixel?: number;
    }
  | undefined;

const findShownTarget = () =>
  ($<HTMLInputElement>('showVolume').checked && findTarget()) || undefined;

export const drawHandles = (): void => {
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;

  if (overlay.width !== width * ratio || overlay.height !== height * ratio) {
    overlay.width = width * ratio;
    overlay.height = height * ratio;
  }

  const ctx = overlay.getContext('2d')!;

  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const found = findShownTarget();

  if (!found) {
    return;
  }

  const { matrix } = viewer.getCamera();

  ctx.font = '10px sans-serif';
  for (const handle of listHandles(found.def)) {
    const at = project(matrix, add(found.origin, handle.at));

    if (!at) {
      continue;
    }
    ctx.fillStyle = drag?.handle.id === handle.id ? '#fff' : '#ffcc33';
    ctx.strokeStyle = '#000';
    ctx.beginPath();
    if (handle.kind === 'size') {
      ctx.rect(
        at[0] - RADIUS / 1.4,
        at[1] - RADIUS / 1.4,
        RADIUS * 1.4,
        RADIUS * 1.4,
      );
    } else {
      ctx.arc(at[0], at[1], RADIUS, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffcc33';
    ctx.fillText(handle.label, at[0] + 9, at[1] - 6);
  }
};

const send = (handle: Handle, values: number[]) =>
  handle.ids.forEach((id, index) => {
    const value = handle.kind === 'size' && handle.format === 'coord' ? values[handle.part] : values[index];

    if (state.scene) {
      state.scene.values[id] = value;
    }
    post({ kind: 'set', id, value });
  });

export const attachHandles = (): void => {
  canvas.addEventListener(
    'pointerdown',
    (event) => {
      const found = findShownTarget();

      if (!found || event.button !== 0) {
        return;
      }

      const box = canvas.getBoundingClientRect();
      const pointer: [number, number] = [
        event.clientX - box.left,
        event.clientY - box.top,
      ];
      const { matrix, basis } = viewer.getCamera();
      const handle = listHandles(found.def).find((each) => {
        const at = project(matrix, add(found.origin, each.at));

        return (
          at && Math.hypot(at[0] - pointer[0], at[1] - pointer[1]) <= RADIUS + 3
        );
      });

      if (!handle) {
        return;
      }
      event.stopImmediatePropagation();
      canvas.setPointerCapture(event.pointerId);

      const base = add(found.origin, handle.at);
      const from = project(matrix, base)!;

      if (handle.axis) {
        const to = project(matrix, add(base, handle.axis)) ?? from;

        drag = {
          handle,
          start: pointer,
          along: [to[0] - from[0], to[1] - from[1]],
        };
      } else {
        const { right, up } = basis;
        const step = project(matrix, add(base, right)) ?? from;

        drag = {
          handle,
          start: pointer,
          along: [0, 0],
          right,
          up,
          perPixel:
            1 /
            Math.max(1e-3, Math.hypot(step[0] - from[0], step[1] - from[1])),
        };
      }
    },
    { capture: true },
  );
  canvas.addEventListener(
    'pointermove',
    (event) => {
      if (!drag) {
        return;
      }
      event.stopImmediatePropagation();

      const box = canvas.getBoundingClientRect();
      const dx = event.clientX - box.left - drag.start[0];
      const dy = event.clientY - box.top - drag.start[1];
      const { handle } = drag;

      if (handle.axis) {
        const [ax, ay] = drag.along;
        const length = ax * ax + ay * ay;

        send(handle, dragHandle(handle, length > 1e-6 ? (dx * ax + dy * ay) / length : 0));
      } else {
        const offset = add(
          add([0, 0, 0], drag.right!, dx * drag.perPixel!),
          drag.up!,
          -dy * drag.perPixel!,
        );

        send(handle, dragHandle(handle, offset));
      }
    },
    { capture: true },
  );
  canvas.addEventListener(
    'pointerup',
    () => {
      drag = undefined;
    },
    { capture: true },
  );
};
