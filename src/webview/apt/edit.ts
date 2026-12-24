import type { Matrix2, Rect } from '../../formats/apt/aptMovie';
import { send } from './send';
import { absoluteOf, moveEdit, placementOf } from './placement';
import { getEditableSelection, isLocked, isOnTimeline, notifyPick } from './selection';
import { state } from './state';
import type { Instance } from './instance';
import {
  IDENTITY,
  apply,
  invert,
  getLocalBounds,
  multiply,
  transformRect,
  union,
} from './scene';
import type { Affine } from './scene';
import {
  currentPlayer,
  getInspectedInstance,
  measureInstanceBox,
  getPixelSize,
  play,
  render,
  getSceneLeaves,
  addTool,
  findInstanceAt,
  getStageExtent,
  view,
} from './stage';

const HANDLE = 5;
const KNOB_OFFSET = 22;
const SNAP = 6;
const DRAG_START = 3;

type Mode =
  | { kind: 'move' }
  | {
      kind: 'scale';
      anchor: [number, number];
      handle: [number, number];
      axes: 'x' | 'y' | 'xy';
    }
  | { kind: 'rotate' };

interface Drag {
  instance: Instance;
  mode: Mode;
  start: [number, number];
  placement: Affine;
  parent: Affine;
  box?: Rect;
  lines: { xs: number[]; ys: number[] };
  moved: boolean;
}

let drag: Drag | undefined;
let group: Group | undefined;
let guides: { x?: number; y?: number } = {};

interface Group {
  start: [number, number];
  items: { instance: Instance; placement: Affine }[];
  parent: Affine;
  box: Rect;
  lines: { xs: number[]; ys: number[] };
  by: [number, number];
}

const handlesShown = (instance: Instance | undefined): instance is Instance =>
  isEditable(instance) &&
  instance.path !== state.entered &&
  !(view.wireframe && instance.character?.type === 'shape');

export const isEditable = (
  instance: Instance | undefined,
): instance is Instance => isOnTimeline(instance) && !isLocked(instance.path);

const ownBox = (instance: Instance): Rect | undefined => {
  const back = invert(absoluteOf(instance));

  return union(
    getSceneLeaves()
      .filter((leaf) => {
        for (let at: Instance | undefined = leaf.instance; at; at = at.parent) {
          if (at === instance) {
            return true;
          }
        }
        return false;
      })
      .map((leaf) =>
        transformRect(multiply(back, leaf.matrix), getLocalBounds(leaf)),
      ),
  );
};

const handlesOf = ([l, t, r, b]: Rect): {
  at: [number, number];
  mode: Mode;
}[] => {
  const mx = (l + r) / 2;
  const my = (t + b) / 2;
  const scale = (
    at: [number, number],
    anchor: [number, number],
    axes: 'x' | 'y' | 'xy',
  ) => ({ at, mode: { kind: 'scale' as const, anchor, handle: at, axes } });

  return [
    scale([l, t], [r, b], 'xy'),
    scale([r, t], [l, b], 'xy'),
    scale([r, b], [l, t], 'xy'),
    scale([l, b], [r, t], 'xy'),
    scale([mx, t], [mx, b], 'y'),
    scale([r, my], [l, my], 'x'),
    scale([mx, b], [mx, t], 'y'),
    scale([l, my], [r, my], 'x'),
  ];
};

const knobOf = (instance: Instance, box: Rect): [number, number] => {
  const matrix = absoluteOf(instance);
  const top = apply(matrix, [(box[0] + box[2]) / 2, box[1]]);
  const centre = apply(matrix, [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]);
  const length = Math.hypot(top[0] - centre[0], top[1] - centre[1]) || 1;
  const reach = KNOB_OFFSET * getPixelSize();

  return [
    top[0] + ((top[0] - centre[0]) / length) * reach,
    top[1] + ((top[1] - centre[1]) / length) * reach,
  ];
};

const near = (a: [number, number], b: [number, number]) =>
  Math.hypot(a[0] - b[0], a[1] - b[1]) <= (HANDLE + 2) * getPixelSize();

const modeAt = (point: [number, number]): Mode | undefined => {
  const instance = getInspectedInstance();
  const box = instance && handlesShown(instance) ? ownBox(instance) : undefined;

  if (!instance || !box) {
    return undefined;
  }
  if (near(point, knobOf(instance, box))) {
    return { kind: 'rotate' };
  }

  const matrix = absoluteOf(instance);
  const handle = handlesOf(box).find((each) =>
    near(point, apply(matrix, each.at)),
  );

  if (handle) {
    return handle.mode;
  }

  const [x, y] = apply(invert(matrix), point);

  return x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3]
    ? { kind: 'move' }
    : undefined;
};

const snapLines = (instance: Instance, moved: ReadonlySet<Instance> = new Set([instance])): { xs: number[]; ys: number[] } => {
  const xs: number[] = [];
  const ys: number[] = [];
  const add = ([l, t, r, b]: Rect) => {
    xs.push(l, (l + r) / 2, r);
    ys.push(t, (t + b) / 2, b);
  };

  for (const sibling of instance.parent?.children.values() ?? []) {
    const box = moved.has(sibling) ? undefined : measureInstanceBox(sibling);

    if (box) {
      add(box);
    }
  }

  const root = currentPlayer().root;

  if (root.character?.type === 'movie') {
    add([0, 0, root.movie.record.screenWidth, root.movie.record.screenHeight]);
  }
  return { xs, ys };
};

const snap = (box: Rect, lines: { xs: number[]; ys: number[] }) => {
  const reach = SNAP * getPixelSize();
  const best = (own: number[], targets: number[]) => {
    let found: { by: number; at: number } | undefined;

    for (const value of own) {
      for (const target of targets) {
        const by = target - value;

        if (
          Math.abs(by) <= reach &&
          (!found || Math.abs(by) < Math.abs(found.by))
        ) {
          found = { by, at: target };
        }
      }
    }
    return found;
  };

  return {
    x: best([box[0], (box[0] + box[2]) / 2, box[2]], lines.xs),
    y: best([box[1], (box[1] + box[3]) / 2, box[3]], lines.ys),
  };
};

const setPlacement = (instance: Instance, matrix: Affine) => {
  instance.matrix = matrix.slice(0, 4) as Matrix2;
  instance.translate = [matrix[4], matrix[5]];
};

export const commit = (instance: Instance, matrix: Affine): void => {
  send({
    kind: 'placement',
    offset: instance.matrixItem!,
    change: {
      matrix: matrix.slice(0, 4) as Matrix2,
      translate: [matrix[4], matrix[5]],
    },
  });
};

export const nudge = (dx: number, dy: number): boolean => {
  const selected = getEditableSelection(currentPlayer());

  if (!selected.length) {
    return false;
  }
  if (selected.length > 1) {
    send({
      kind: 'batch',
      edits: selected.map((instance) => moveEdit(instance, dx, dy, IDENTITY)),
    });
    return true;
  }

  const [instance] = selected;
  const placement = placementOf(instance);

  commit(instance, [
    ...(placement.slice(0, 4) as Matrix2),
    placement[4] + dx,
    placement[5] + dy,
  ]);
  return true;
};

const moveGroup = (point: [number, number], event: MouseEvent) => {
  const { start, items, parent, box, lines } = group!;
  let dx = point[0] - start[0];
  let dy = point[1] - start[1];

  guides = {};
  if (event.shiftKey) {
    if (Math.abs(dx) > Math.abs(dy)) {
      dy = 0;
    } else {
      dx = 0;
    }
  }
  if (!event.altKey) {
    const snapped = snap([box[0] + dx, box[1] + dy, box[2] + dx, box[3] + dy], lines);

    dx += snapped.x?.by ?? 0;
    dy += snapped.y?.by ?? 0;
    guides = { x: snapped.x?.at, y: snapped.y?.at };
  }
  group!.by = [dx, dy];

  const inParent = invert(parent);
  const [ox, oy] = apply(inParent, [0, 0]);
  const [px, py] = apply(inParent, [dx, dy]);

  for (const { instance, placement } of items) {
    setPlacement(instance, [...(placement.slice(0, 4) as Matrix2), placement[4] + px - ox, placement[5] + py - oy]);
  }
  render();
};

const startGroup = (point: [number, number], event: MouseEvent): boolean => {
  const selected = getEditableSelection(currentPlayer());

  if (selected.length < 2 || event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey) {
    return false;
  }

  const boxes = selected.map(measureInstanceBox);
  const isOn = boxes.some((box) => box && point[0] >= box[0] && point[0] <= box[2] && point[1] >= box[1] && point[1] <= box[3]);
  const whole = union(boxes.filter((box) => !!box));

  if (!isOn || !whole) {
    return false;
  }
  play(false);
  group = {
    start: point,
    items: selected.map((instance) => ({ instance, placement: placementOf(instance) })),
    parent: absoluteOf(selected[0].parent!),
    box: whole,
    lines: snapLines(selected[0], new Set(selected)),
    by: [0, 0],
  };
  return true;
};

const update = (point: [number, number], event: MouseEvent) => {
  const { instance, mode, start, placement, parent } = drag!;
  const toParent = invert(parent);
  let next: Affine;

  guides = {};

  if (mode.kind === 'move') {
    let dx = point[0] - start[0];
    let dy = point[1] - start[1];

    if (event.shiftKey) {
      if (Math.abs(dx) > Math.abs(dy)) {
        dy = 0;
      } else {
        dx = 0;
      }
    }
    if (!event.altKey && drag!.box) {
      const [l, t, r, b] = drag!.box;
      const snapped = snap([l + dx, t + dy, r + dx, b + dy], drag!.lines);

      dx += snapped.x?.by ?? 0;
      dy += snapped.y?.by ?? 0;
      guides = { x: snapped.x?.at, y: snapped.y?.at };
    }

    const [ox, oy] = apply(toParent, [0, 0]);
    const [px, py] = apply(toParent, [dx, dy]);

    next = [
      ...(placement.slice(0, 4) as Matrix2),
      placement[4] + px - ox,
      placement[5] + py - oy,
    ];
  } else if (mode.kind === 'scale') {
    const own = invert(multiply(parent, placement));
    const [px, py] = apply(own, point);
    const [ax, ay] = mode.anchor;
    const [hx, hy] = mode.handle;
    let sx = mode.axes === 'y' ? 1 : (px - ax) / (hx - ax || 1);
    let sy = mode.axes === 'x' ? 1 : (py - ay) / (hy - ay || 1);

    if (event.shiftKey && mode.axes === 'xy') {
      const uniform = Math.max(Math.abs(sx), Math.abs(sy));

      sx = Math.sign(sx || 1) * uniform;
      sy = Math.sign(sy || 1) * uniform;
    }
    next = multiply(placement, [sx, 0, 0, sy, ax - sx * ax, ay - sy * ay]);
  } else {
    const pivot: [number, number] = [placement[4], placement[5]];
    const from = apply(toParent, start);
    const to = apply(toParent, point);
    let angle =
      Math.atan2(to[1] - pivot[1], to[0] - pivot[0]) -
      Math.atan2(from[1] - pivot[1], from[0] - pivot[0]);

    if (event.shiftKey) {
      angle = Math.round(angle / (Math.PI / 12)) * (Math.PI / 12);
    }

    const cos = Math.cos(angle);
    const sin = Math.sin(angle);

    next = multiply(
      [
        cos,
        sin,
        -sin,
        cos,
        pivot[0] - cos * pivot[0] + sin * pivot[1],
        pivot[1] - sin * pivot[0] - cos * pivot[1],
      ],
      placement,
    );
  }

  setPlacement(instance, next);
  drag!.moved = true;
  render();
};

const box = (
  ctx: CanvasRenderingContext2D,
  matrix: Affine,
  [l, t, r, b]: Rect,
) => {
  const corners = [
    [l, t],
    [r, t],
    [r, b],
    [l, b],
  ].map((corner) => apply(matrix, corner as [number, number]));

  ctx.beginPath();
  corners.forEach(([x, y], index) =>
    index ? ctx.lineTo(x, y) : ctx.moveTo(x, y),
  );
  ctx.closePath();
  ctx.stroke();
};

const drawGuides = (ctx: CanvasRenderingContext2D, pixel: number) => {
  const extent = getStageExtent();

  if (!extent) {
    return;
  }
  ctx.save();
  ctx.lineWidth = pixel;
  ctx.strokeStyle = 'rgba(255,0,200,0.9)';
  ctx.setLineDash([4 * pixel, 3 * pixel]);
  ctx.beginPath();
  if (guides.x !== undefined) {
    ctx.moveTo(guides.x, extent[1] - 1000);
    ctx.lineTo(guides.x, extent[3] + 1000);
  }
  if (guides.y !== undefined) {
    ctx.moveTo(extent[0] - 1000, guides.y);
    ctx.lineTo(extent[2] + 1000, guides.y);
  }
  ctx.stroke();
  ctx.restore();
};

addTool({
  down(point, event) {
    if (getEditableSelection(currentPlayer()).length > 1) {
      return startGroup(point, event);
    }

    let mode = modeAt(point);
    let instance = getInspectedInstance();

    if (!mode && event.button === 0 && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
      const hit = findInstanceAt(point);

      if (isEditable(hit) && hit !== instance) {
        state.inspected = hit.path;
        notifyPick();
        instance = hit;
        mode = { kind: 'move' };
      }
    }

    if (!mode || !instance || event.button !== 0 || (mode.kind === 'move' && (event.shiftKey || event.ctrlKey || event.metaKey))) {
      return false;
    }
    if (view.playing) {
      play(false);
    }
    drag = {
      instance,
      mode,
      start: point,
      placement: placementOf(instance),
      parent: absoluteOf(instance.parent!),
      box: measureInstanceBox(instance),
      lines: snapLines(instance),
      moved: false,
    };
    return true;
  },
  move(point, event) {
    if (group) {
      moveGroup(point, event);
      return true;
    }
    if (!drag) {
      return false;
    }
    if (!drag.moved && Math.hypot(point[0] - drag.start[0], point[1] - drag.start[1]) < DRAG_START * getPixelSize()) {
      return true;
    }
    update(point, event);
    return true;
  },
  up() {
    if (group && (group.by[0] || group.by[1])) {
      const { items, by, parent } = group;

      items.forEach(({ instance, placement }) => setPlacement(instance, placement));
      send({ kind: 'batch', edits: items.map(({ instance }) => moveEdit(instance, ...by, parent)) });
    }
    group = undefined;
    if (drag?.moved) {
      commit(drag.instance, placementOf(drag.instance));
    }
    drag = undefined;
    guides = {};
  },
  draw(ctx, pixel) {
    const several = getEditableSelection(currentPlayer()).length > 1;
    const instance = getInspectedInstance();
    const own = !several && handlesShown(instance) ? ownBox(instance) : undefined;

    drawGuides(ctx, pixel);
    if (!instance || !own) {
      return;
    }

    const matrix = absoluteOf(instance);
    const knob = knobOf(instance, own);
    const top = apply(matrix, [(own[0] + own[2]) / 2, own[1]]);
    ctx.setLineDash([]);
    ctx.lineWidth = pixel;
    ctx.strokeStyle = 'rgba(30,140,255,1)';
    box(ctx, matrix, own);
    ctx.beginPath();
    ctx.moveTo(...top);
    ctx.lineTo(...knob);
    ctx.stroke();

    ctx.fillStyle = 'white';
    for (const handle of handlesOf(own)) {
      const [x, y] = apply(matrix, handle.at);

      ctx.fillRect(
        x - HANDLE * pixel,
        y - HANDLE * pixel,
        2 * HANDLE * pixel,
        2 * HANDLE * pixel,
      );
      ctx.strokeRect(
        x - HANDLE * pixel,
        y - HANDLE * pixel,
        2 * HANDLE * pixel,
        2 * HANDLE * pixel,
      );
    }
    ctx.beginPath();
    ctx.arc(knob[0], knob[1], HANDLE * pixel, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const origin = apply(matrix, [0, 0]);

    ctx.beginPath();
    ctx.arc(origin[0], origin[1], 2.5 * pixel, 0, Math.PI * 2);
    ctx.stroke();
  },
  cursor(point) {
    if (getEditableSelection(currentPlayer()).length > 1) {
      return undefined;
    }

    const mode = drag?.mode ?? modeAt(point);

    return !mode
      ? undefined
      : mode.kind === 'move'
        ? 'move'
        : mode.kind === 'rotate'
          ? 'grab'
          : mode.axes === 'x'
            ? 'ew-resize'
            : mode.axes === 'y'
              ? 'ns-resize'
              : 'nwse-resize';
  },
});
