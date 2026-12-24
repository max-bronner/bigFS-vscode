import { openMenu } from '../shared/popupMenu';
import type { Rect } from '../../formats/apt/aptMovie';
import { byId } from './dom';
import type { Instance } from './instance';
import { itemMenu } from './itemCommands';
import { getSelectedPaths, isPickable, notifyPick, setSelection, toggleSelection } from './selection';
import {
  addFallbackTool,
  currentPlayer,
  findInstanceAt,
  getInspectedInstance,
  getScope,
  measureInstanceBox,
  pointAt,
  render,
  view,
} from './stage';
import { state } from './state';

let start: [number, number] | undefined;
let end: [number, number] | undefined;
let isAdding = false;

const boxOf = ([x1, y1]: [number, number], [x2, y2]: [number, number]): Rect => [
  Math.min(x1, x2),
  Math.min(y1, y2),
  Math.max(x1, x2),
  Math.max(y1, y2),
];

const touches = ([l, t, r, b]: Rect, [left, top, right, bottom]: Rect) =>
  left <= r && right >= l && top <= b && bottom >= t;

const instancesIn = (area: Rect): Instance[] => {
  const scope = getScope() ?? currentPlayer().root;

  return [...scope.children.values()].filter((each) => {
    const box = isPickable(each.path) ? measureInstanceBox(each) : undefined;

    return !!box && touches(area, box);
  });
};

addFallbackTool({
  down(point, event) {
    if (event.button === 2) {
      return true;
    }

    const isModified = event.shiftKey || event.ctrlKey || event.metaKey;
    const hit = findInstanceAt(point);

    if (event.button !== 0 || (hit && !isModified)) {
      return false;
    }
    if (hit) {
      toggleSelection(hit.path);
      notifyPick();
      return true;
    }
    start = end = point;
    isAdding = isModified;
    return true;
  },
  move(point) {
    if (!start) {
      return false;
    }
    end = point;
    render();
    return true;
  },
  up() {
    if (!start || !end) {
      return;
    }

    const found = instancesIn(boxOf(start, end)).map((each) => each.path);
    const kept = isAdding ? getSelectedPaths() : [];

    setSelection([...new Set([...kept, ...found])]);
    start = end = undefined;
    notifyPick();
  },
  draw(ctx, pixel) {
    ctx.lineWidth = pixel;
    ctx.strokeStyle = 'rgba(255,0,255,0.9)';
    ctx.setLineDash([]);
    for (const path of getSelectedPaths()) {
      const instance = currentPlayer().find(path);
      const box = instance && instance !== getInspectedInstance() ? measureInstanceBox(instance) : undefined;

      if (box) {
        ctx.strokeRect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
      }
    }
    if (start && end) {
      const [l, t, r, b] = boxOf(start, end);

      ctx.setLineDash([4 * pixel, 3 * pixel]);
      ctx.strokeRect(l, t, r - l, b - t);
    }
  },
  cursor: () => undefined,
});

const canvas = byId<HTMLCanvasElement>('stage');

canvas.addEventListener('contextmenu', (event) => {
  event.preventDefault();
  if (!state.movie || view.interact) {
    return;
  }

  const hit = findInstanceAt(pointAt(event));

  if (hit && !getSelectedPaths().includes(hit.path)) {
    setSelection([hit.path]);
    notifyPick();
  }
  openMenu(itemMenu(), { x: event.clientX, y: event.clientY }, canvas);
});
