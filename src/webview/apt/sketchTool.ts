import { l10n } from '../../core/l10n';
import type { Rect } from '../../formats/apt/aptMovie';
import { byId } from './dom';
import type { Instance } from './instance';
import { cancelPlacement } from './placeTool';
import { apply, invert, transformRect } from './scene';
import type { Affine } from './scene';
import { addTool, currentPlayer, getPixelSize, play, pointAt, render, setStageRoom, view } from './stage';
import { state } from './state';

type Point = [number, number];

export interface Sketch {
  kind: 'rectangle' | 'polygon' | 'line' | 'point';
  owner: Instance;
  matrix: Affine;
  room?: Rect;
  finish(points: Point[]): void;
}

const REACH = 6;
const COLOUR = 'rgba(0,255,140,0.95)';

const HINTS: Record<Sketch['kind'], () => string> = {
  rectangle: () => l10n.t('Drag a rectangle on the stage. Esc cancels.'),
  polygon: () => l10n.t('Click the corners on the stage; Enter, a double click or the first corner closes. Backspace takes the last back, Esc cancels.'),
  line: () => l10n.t('Click the points on the stage; Enter or a double click ends. Backspace takes the last back, Esc cancels.'),
  point: () => l10n.t('Click a triangle or a line to remove it. Esc ends.'),
};

let sketch: Sketch | undefined;
let shown = -1;
let hint: HTMLElement | undefined;
let points: Point[] = [];
let pointer: Point | undefined;
let isDragging = false;
let isRegistered = false;

const getLiveSketch = (): Sketch | undefined => {
  if (!sketch) {
    return undefined;
  }

  const { owner } = sketch;
  const now = currentPlayer().find(owner.path);

  if (view.interact || !hint?.isConnected || state.selected !== shown || now?.id !== owner.id || now.movie.name !== owner.movie.name) {
    cancelSketch();
  } else {
    sketch.owner = now;
  }
  return sketch;
};

const getDistance = ([ax, ay]: Point, [bx, by]: Point) => Math.hypot(ax - bx, ay - by) / getPixelSize();

const toSketch = ({ matrix }: Sketch, point: Point): Point =>
  apply(invert(matrix), point).map((value) => Math.round(value * 20) / 20) as Point;

const boxOf = ([ax, ay]: Point, [bx, by]: Point): Point[] => [
  [Math.min(ax, bx), Math.min(ay, by)],
  [Math.max(ax, bx), Math.min(ay, by)],
  [Math.max(ax, bx), Math.max(ay, by)],
  [Math.min(ax, bx), Math.max(ay, by)],
];

export const cancelSketch = (): void => {
  if (!sketch) {
    return;
  }
  sketch = undefined;
  points = [];
  isDragging = false;
  setStageRoom(undefined);
  if (hint?.isConnected) {
    byId('placing').hidden = true;
    byId('placing').replaceChildren();
  }
};

export const getSketching = (): Pick<Sketch, 'kind' | 'owner'> | undefined => getLiveSketch();

const complete = () => {
  const { kind, finish } = sketch!;
  const drawn = points.filter((point, index) => !index || point.join() !== points[index - 1].join());

  if (drawn.length < (kind === 'line' ? 2 : 3)) {
    return;
  }
  cancelSketch();
  finish(drawn);
  render();
};

const add = (point: Point) => {
  const [first] = points;

  if (sketch!.kind === 'polygon' && points.length > 2 && getDistance(apply(sketch!.matrix, first), point) <= REACH) {
    complete();
  } else {
    points.push(toSketch(sketch!, point));
  }
};

const isTyping = (event: KeyboardEvent) => ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes((event.target as HTMLElement).tagName);

const KEYS: Record<string, () => void> = {
  Escape: cancelSketch,
  Enter: () => sketch!.kind !== 'rectangle' && sketch!.kind !== 'point' && complete(),
  Backspace: () => void points.pop(),
};

const register = () => {
  const stage = byId('stage');

  addTool({
    down: (point, event) => {
      if (!getLiveSketch() || event.button !== 0) {
        return false;
      }
      pointer = point;
      if (sketch!.kind === 'rectangle') {
        points = [point];
        isDragging = true;
      } else if (sketch!.kind === 'point') {
        sketch!.finish([toSketch(sketch!, point)]);
      } else {
        add(point);
      }
      render();
      return true;
    },
    move: (point) => {
      pointer = point;
      render();
      return true;
    },
    up: () => {
      if (!sketch || !isDragging) {
        return;
      }
      isDragging = false;
      if (pointer && getDistance(points[0], pointer) > REACH) {
        points = boxOf(toSketch(sketch, points[0]), toSketch(sketch, pointer));
        complete();
      }
      points = [];
      render();
    },
    draw: (ctx, pixel) => {
      const drawing = getLiveSketch();

      if (!drawing || !points.length || !pointer) {
        return;
      }

      const drawn =
        drawing.kind === 'rectangle'
          ? boxOf(toSketch(drawing, points[0]), toSketch(drawing, pointer))
          : [...points, toSketch(drawing, pointer)];

      ctx.lineWidth = 1.5 * pixel;
      ctx.strokeStyle = COLOUR;
      ctx.fillStyle = 'rgba(0,255,140,0.2)';
      ctx.beginPath();
      drawn.forEach((point, index) => (index ? ctx.lineTo(...apply(drawing.matrix, point)) : ctx.moveTo(...apply(drawing.matrix, point))));
      if (drawing.kind !== 'line') {
        ctx.closePath();
        ctx.fill('evenodd');
      }
      ctx.stroke();
      if (drawing.kind !== 'rectangle') {
        ctx.fillStyle = 'white';
        for (const point of points) {
          const [x, y] = apply(drawing.matrix, point);

          ctx.fillRect(x - 3 * pixel, y - 3 * pixel, 6 * pixel, 6 * pixel);
        }
      }
    },
    cursor: () => (getLiveSketch() ? 'crosshair' : undefined),
  });
  stage.addEventListener('mousemove', (event) => {
    if (getLiveSketch() && !isDragging) {
      pointer = pointAt(event);
      if (points.length) {
        render();
      }
    }
  });
  window.addEventListener(
    'dblclick',
    (event) => {
      if (event.target === stage && getLiveSketch()) {
        event.stopPropagation();
        if (sketch!.kind === 'polygon' || sketch!.kind === 'line') {
          complete();
        }
      }
    },
    true,
  );
  window.addEventListener(
    'keydown',
    (event) => {
      const run = !isTyping(event) || event.key === 'Escape' ? KEYS[event.key] : undefined;

      if (getLiveSketch() && run) {
        event.preventDefault();
        event.stopPropagation();
        run();
        render();
      }
    },
    true,
  );
};

export const startSketch = (next: Sketch): void => {
  const cancel = document.createElement('button');

  if (view.interact) {
    byId('mode-inspect').click();
  }
  play(false);
  cancelPlacement();
  cancelSketch();
  if (!isRegistered) {
    isRegistered = true;
    register();
  }
  sketch = { ...next, owner: currentPlayer().find(next.owner.path) ?? next.owner };
  points = [];
  shown = state.selected;
  hint = document.createElement('span');
  setStageRoom(next.room && transformRect(next.matrix, next.room));
  hint.textContent = HINTS[next.kind]();
  cancel.textContent = next.kind === 'point' ? l10n.t('Done') : l10n.t('Cancel');
  cancel.onclick = () => {
    cancelSketch();
    render();
  };
  byId('placing').replaceChildren(hint, cancel);
  byId('placing').hidden = false;
  (document.activeElement as HTMLElement | null)?.blur();
  render();
};
