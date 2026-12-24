import type { GraphNode } from '../../game/objects/objectGraph';
import type { Plane } from '../shared/plane/plane';
import type { PlaneNodes } from '../shared/plane/planeNodes';
import { createNodeDrags } from '../shared/plane/nodeDrags';
import type { PageContext } from './pageState';

export interface PlaneDragsContext extends PageContext {
  plane: Plane;
  nodes: PlaneNodes;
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
  nodes,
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
  const followMoved = (ids: Iterable<string>) => {
    const frames = new Set<string>();

    for (const id of ids) {
      const frame = state.framesByNode.get(id);

      if (frame) {
        frames.add(frame);
      }
    }
    for (const frame of frames) {
      placeFrame(frame);
    }
    redrawWiresOf(ids);
    scheduleMinimap();
  };

  const drags = createNodeDrags({
    plane,
    viewport,
    background: [world, wireLayer],
    nodes,
    selected: state.selected,
    getPosition: (id) => state.positions[id],
    setSelection,
    isSnapping: () => state.isSnapping,
    placeNode: (id, at) => {
      state.positions[id] = at;
      moveNodeView(id);
    },
    onMoved: followMoved,
    closeMenu,
    findWireAt,
  });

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
    let isModuleAlone = false;

    drags.startNodeDrag(node.id, event, {
      start: () => {
        isModuleAlone = node.kind === 'module' && state.selected.size === 1 && state.selected.has(node.id);
      },
      move: (moved) => {
        if (isModuleAlone) {
          moduleDrop.hover(node, moved.clientX, moved.clientY);
        }
      },
      end: ({ event: ended, isCancelled, hasMoved, from }) => {
        if (isModuleAlone && isCancelled) {
          moduleDrop.clear();
        }
        if (!hasMoved) {
          return;
        }
        if (isModuleAlone && !isCancelled && moduleDrop.drop(node, ended.clientX, ended.clientY)) {
          state.positions[node.id] = from[node.id];
          moveNodeView(node.id);
          followMoved([node.id]);
          return;
        }
        keepMoved();
      },
    });
  };

  return { moveSelection: drags.moveSelection, keepMoved, startNodeDrag, onBackgroundDown: drags.onBackgroundDown };
};
