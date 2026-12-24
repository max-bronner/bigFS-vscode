import { element } from '../element';
import { followPointer } from '../followPointer';
import type { Plane, Point } from './plane';
import type { PlacedNode, PlaneNodes } from './planeNodes';

const SNAP_STEP = 20;

export interface NodeDragsOptions {
  plane: Plane;
  viewport: HTMLElement;
  background: readonly Element[];
  nodes: PlaneNodes;
  selected: ReadonlySet<string>;
  getPosition(id: string): Point | undefined;
  setSelection(ids: Iterable<string>, wire?: string): void;
  isSnapping(): boolean;
  placeNode(id: string, at: Point): void;
  onMoved(ids: ReadonlySet<string>): void;
  closeMenu(): void;
  findWireAt?(clientX: number, clientY: number): string | undefined;
}

export interface NodeDragEnd {
  event: PointerEvent;
  isCancelled: boolean;
  hasMoved: boolean;
  from: Readonly<Record<string, Point>>;
}

export interface NodeDragHandlers {
  start?(): void;
  move?(event: PointerEvent): void;
  end?(ended: NodeDragEnd): void;
}

export const listNodesInBox = (nodes: readonly PlacedNode[], a: Point, b: Point): PlacedNode[] => {
  const [minX, maxX, minY, maxY] = [Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.y, b.y), Math.max(a.y, b.y)];

  return nodes.filter((node) => node.x < maxX && node.x + node.width > minX && node.y < maxY && node.y + node.height > minY);
};

export const createNodeDrags = ({
  plane,
  viewport,
  background,
  nodes,
  selected,
  getPosition,
  setSelection,
  isSnapping,
  placeNode,
  onMoved,
  closeMenu,
  findWireAt,
}: NodeDragsOptions) => {
  const snapPoint = (point: Point): Point =>
    isSnapping() ? { x: Math.round(point.x / SNAP_STEP) * SNAP_STEP, y: Math.round(point.y / SNAP_STEP) * SNAP_STEP } : point;

  const moveSelection = (dx: number, dy: number, from: Readonly<Record<string, Point>>) => {
    for (const id of selected) {
      const start = from[id];

      if (start) {
        placeNode(id, snapPoint({ x: start.x + dx, y: start.y + dy }));
      }
    }
    onMoved(selected);
  };

  const startNodeDrag = (id: string, event: PointerEvent, { start: onStart, move, end }: NodeDragHandlers = {}) => {
    event.preventDefault();
    if (event.shiftKey) {
      setSelection(selected.has(id) ? [...selected].filter((each) => each !== id) : [...selected, id]);
    } else if (!selected.has(id)) {
      setSelection([id]);
    }

    const start = { x: event.clientX, y: event.clientY };
    const from = Object.fromEntries([...selected].flatMap((each) => {
      const at = getPosition(each);

      return at ? [[each, at]] : [];
    }));
    let hasMoved = false;

    onStart?.();

    followPointer(
      (moved) => {
        hasMoved = true;
        moveSelection((moved.clientX - start.x) / plane.zoom, (moved.clientY - start.y) / plane.zoom, from);
        move?.(moved);
      },
      (ended, isCancelled) => end?.({ event: ended, isCancelled, hasMoved, from }),
    );
  };

  const onBackgroundDown = (event: PointerEvent) => {
    const target = event.target as Element;

    if (target !== viewport && !background.includes(target)) {
      return;
    }
    closeMenu();
    viewport.focus({ preventScroll: true });
    event.preventDefault();

    const wire = event.button === 0 && !event.shiftKey ? findWireAt?.(event.clientX, event.clientY) : undefined;

    if (wire) {
      setSelection([], wire);
      return;
    }
    if (event.button === 2) {
      return;
    }

    const start = { x: event.clientX, y: event.clientY };
    const isBox = event.button === 0 && event.shiftKey;
    const box = element('div', undefined, 'box-select');
    const bounds = viewport.getBoundingClientRect();
    let last = start;
    let hasMoved = false;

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
        setSelection(
          listNodesInBox(nodes.list(), plane.toPlane(start.x, start.y), plane.toPlane(ended.clientX, ended.clientY)).map((node) => node.id),
        );
      } else if (!hasMoved) {
        setSelection([]);
      }
    };

    followPointer(move, end);
  };

  return { moveSelection, startNodeDrag, onBackgroundDown };
};
