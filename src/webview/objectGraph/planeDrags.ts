import type { GraphNode } from '../../game/objects/objectGraph';
import { NODE_WIDTH } from '../../game/objects/objectGraphLayout';
import type { Point } from '../../game/objects/objectGraphLayout';
import { element } from '../shared/element';
import { followPointer } from './followPointer';
import type { Plane } from './plane';
import type { PageContext } from './pageState';

const SNAP_STEP = 20;

export interface PlaneDragsContext extends PageContext {
  plane: Plane;
  setSelection(ids: Iterable<string>, wire?: string): void;
  redrawWiresOf(ids: Iterable<string>): void;
  moveNodeView(id: string): void;
  placeFrame(id: string): void;
  scheduleMinimap(): void;
  keepLayout(): void;
  closeMenu(): void;
  findWireAt(clientX: number, clientY: number): string | undefined;
  moduleDrop: {
    hover(node: GraphNode, clientX: number, clientY: number): void;
    drop(node: GraphNode, clientX: number, clientY: number): boolean;
    clear(): void;
  };
}

export const createPlaneDrags = ({
  state,
  elements: { viewport, world, wireLayer },
  plane,
  setSelection,
  redrawWiresOf,
  moveNodeView,
  placeFrame,
  scheduleMinimap,
  keepLayout,
  closeMenu,
  findWireAt,
  moduleDrop,
}: PlaneDragsContext) => {
  const snapPoint = (point: Point): Point =>
    state.isSnapping
      ? { x: Math.round(point.x / SNAP_STEP) * SNAP_STEP, y: Math.round(point.y / SNAP_STEP) * SNAP_STEP }
      : point;

  const moveSelection = (dx: number, dy: number, from: Record<string, Point>) => {
    const frames = new Set<string>();

    for (const id of state.selected) {
      const start = from[id];
      const frame = state.framesByNode.get(id);

      if (start) {
        state.positions[id] = snapPoint({ x: start.x + dx, y: start.y + dy });
        moveNodeView(id);
      }
      if (frame) {
        frames.add(frame);
      }
    }
    for (const frame of frames) {
      placeFrame(frame);
    }
    redrawWiresOf(state.selected);
    scheduleMinimap();
  };

  const keepMoved = () => {
    if (state.viewState.concepts.length) {
      return;
    }
    for (const id of state.selected) {
      if (state.positions[id]) {
        state.layout.positions[id] = state.positions[id];
      }
    }
    keepLayout();
  };

  const startNodeDrag = (node: GraphNode, event: PointerEvent) => {
    event.preventDefault();
    if (event.shiftKey) {
      setSelection(
        state.selected.has(node.id) ? [...state.selected].filter((id) => id !== node.id) : [...state.selected, node.id],
      );
    } else if (!state.selected.has(node.id)) {
      setSelection([node.id]);
    }

    const start = { x: event.clientX, y: event.clientY };
    const from = Object.fromEntries([...state.selected].map((id) => [id, state.positions[id]]));
    const isModuleAlone = node.kind === 'module' && state.selected.size === 1 && state.selected.has(node.id);
    let hasMoved = false;

    const move = (moved: PointerEvent) => {
      hasMoved = true;
      moveSelection((moved.clientX - start.x) / plane.zoom, (moved.clientY - start.y) / plane.zoom, from);
      if (isModuleAlone) {
        moduleDrop.hover(node, moved.clientX, moved.clientY);
      }
    };
    const end = (ended: PointerEvent, isCancelled: boolean) => {
      if (isModuleAlone && isCancelled) {
        moduleDrop.clear();
      }
      if (!hasMoved) {
        return;
      }
      if (isModuleAlone && !isCancelled && moduleDrop.drop(node, ended.clientX, ended.clientY)) {
        state.positions[node.id] = from[node.id];
        moveNodeView(node.id);
        if (state.framesByNode.has(node.id)) {
          placeFrame(state.framesByNode.get(node.id)!);
        }
        redrawWiresOf([node.id]);
        scheduleMinimap();
        return;
      }
      keepMoved();
    };

    followPointer(move, end);
  };

  const onBackgroundDown = (event: PointerEvent) => {
    const target = event.target as Element;

    if (target !== viewport && target !== world && target !== wireLayer) {
      return;
    }
    closeMenu();
    viewport.focus({ preventScroll: true });
    event.preventDefault();

    const wire = event.button === 0 && !event.shiftKey ? findWireAt(event.clientX, event.clientY) : undefined;

    if (wire) {
      setSelection([], wire);
      return;
    }

    const start = { x: event.clientX, y: event.clientY };
    const isBox = event.button === 0 && event.shiftKey;
    const box = element('div', undefined, 'box-select');
    const bounds = viewport.getBoundingClientRect();
    let last = start;
    let hasMoved = false;

    if (event.button === 2) {
      return;
    }
    if (isBox) {
      viewport.append(box);
    } else {
      viewport.classList.add('panning');
    }

    const move = (moved: PointerEvent) => {
      hasMoved = true;
      if (isBox) {
        const left = Math.min(start.x, moved.clientX) - bounds.left;
        const top = Math.min(start.y, moved.clientY) - bounds.top;

        box.style.left = `${left}px`;
        box.style.top = `${top}px`;
        box.style.width = `${Math.abs(moved.clientX - start.x)}px`;
        box.style.height = `${Math.abs(moved.clientY - start.y)}px`;
      } else {
        plane.panBy(moved.clientX - last.x, moved.clientY - last.y);
      }
      last = { x: moved.clientX, y: moved.clientY };
    };
    const end = (ended: PointerEvent, isCancelled: boolean) => {
      viewport.classList.remove('panning');
      box.remove();
      if (isCancelled) {
        return;
      }
      if (isBox) {
        const a = plane.toPlane(start.x, start.y);
        const b = plane.toPlane(ended.clientX, ended.clientY);
        const [minX, maxX, minY, maxY] = [Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.y, b.y), Math.max(a.y, b.y)];

        setSelection(
          [...state.views.values()]
            .filter(({ node, measure }) => {
              const at = state.positions[node.id];

              return at.x < maxX && at.x + NODE_WIDTH > minX && at.y < maxY && at.y + measure.height > minY;
            })
            .map(({ node }) => node.id),
        );
      } else if (!hasMoved) {
        setSelection([]);
      }
    };

    followPointer(move, end);
  };

  return { moveSelection, keepMoved, startNodeDrag, onBackgroundDown };
};
