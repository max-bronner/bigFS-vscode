import { listNodeRows } from '../../game/objects/objectGraph';
import type { GraphNode, GraphWire, ObjectGraph } from '../../game/objects/objectGraph';
import { NODE_WIDTH, measureGraphNode, reflowColumn } from '../../game/objects/objectGraphLayout';
import type { Point } from '../../game/objects/objectGraphLayout';
import { findGraphFrames, placeFramedGraph } from '../../game/objects/objectFrames';
import type { GraphFrame } from '../../game/objects/objectFrames';
import { describeNodeSummary } from '../../game/objects/nodeSummary';
import { keepFocusedField } from '../shared/keepFocusedField';
import { createNodeView, listPortLabels } from './nodeView';
import type { NodeViewHandlers } from './nodeView';
import { createNodeViewCache } from './nodeViewCache';
import { planExtendAll, toggleNodeExtended } from './extendedState';
import { getNamespaceFamily } from './namespaceStyle';
import { createFrameView, getFrameBox, placeFrameView } from './frameView';
import { drawMinimap } from './minimap';
import { followPointer } from './followPointer';
import type { Plane } from './plane';
import type { DrawnWire, PageContext } from './pageState';

const LAYOUT_DELAY = 400;

const MINIMAP_MARGIN = 12;

export interface DrawPlaneContext extends PageContext {
  plane: Plane;
  nodeHandlers: NodeViewHandlers;
  setSelection(ids: Iterable<string>, wire?: string): void;
  inspect(id: string): void;
  createWireView(wire: GraphWire, kept?: DrawnWire): void;
  drawWire(wire: GraphWire): void;
  startNodeDrag(node: GraphNode, event: PointerEvent): void;
}

const patchChildren = (parent: Element, children: readonly Element[]) => {
  const wanted = new Set<Node>(children);

  for (const child of [...parent.children]) {
    if (!wanted.has(child)) {
      child.remove();
    }
  }
  children.forEach((child, at) => {
    if (parent.children[at] !== child) {
      parent.insertBefore(child, parent.children[at] ?? null);
    }
  });
};

const getMinimapColour = (node: GraphNode) => {
  const family = getNamespaceFamily(node.namespace ?? node.keyword);

  return node.kind === 'module' ? 'hsl(0 0% 55% / 0.7)' : `hsl(${family.hue} ${Math.round(60 * family.chroma)}% 55% / 0.85)`;
};

export const createDrawPlane = ({
  state,
  elements: { root, viewport, world, wireLayer, minimap },
  vscode,
  plane,
  nodeHandlers,
  setSelection,
  inspect,
  createWireView,
  drawWire,
  startNodeDrag,
}: DrawPlaneContext) => {
  let layoutTimer: ReturnType<typeof setTimeout> | undefined;
  const keptViews = createNodeViewCache<HTMLElement>();
  let mapToPlane: ((x: number, y: number) => Point) | undefined;
  let minimapFrame = 0;
  let minimapFrameColour: string | undefined;
  let minimapSize = { width: 0, height: 0 };
  const framesByGraph = new WeakMap<ObjectGraph, GraphFrame[]>();
  let laidConcepts = '';

  const isCollapsed = (node: GraphNode) => state.layout.collapsed[node.id] ?? false;

  const isExtended = (node: GraphNode) => state.layout.extended[node.id] ?? false;

  const postLayout = () => {
    clearTimeout(layoutTimer);
    layoutTimer = undefined;
    vscode.postMessage({ kind: 'layout', layoutKey: state.layoutKey, layout: state.layout });
  };

  const postPendingLayout = () => {
    if (layoutTimer !== undefined) {
      postLayout();
    }
  };

  const keepLayout = () => {
    clearTimeout(layoutTimer);
    layoutTimer = setTimeout(postLayout, LAYOUT_DELAY);
  };

  const measureMinimap = () => {
    minimapSize = { width: minimap.clientWidth, height: minimap.clientHeight };
    plane.reserveRight('minimap', minimap.hidden || !minimap.offsetWidth ? 0 : minimap.offsetWidth + 2 * MINIMAP_MARGIN);
  };

  const scheduleMinimap = () => {
    if (minimapFrame || minimap.hidden || viewport.hidden) {
      return;
    }
    minimap.style.right = `${MINIMAP_MARGIN + plane.getReservedRight('minimap')}px`;
    minimapFrame = requestAnimationFrame(() => {
      minimapFrame = 0;
      minimapFrameColour ??= getComputedStyle(document.body).getPropertyValue('--vscode-focusBorder').trim() || '#3794ff';
      mapToPlane = drawMinimap(
        minimap,
        minimapSize,
        [...state.views.values()].map(({ node, measure }) => ({
          ...state.positions[node.id],
          width: NODE_WIDTH,
          height: measure.height,
          color: getMinimapColour(node),
        })),
        plane.getVisibleBounds(),
        minimapFrameColour,
      );
    });
  };

  const onMinimapDown = (event: PointerEvent) => {
    event.stopPropagation();

    const centre = (at: PointerEvent) => {
      const box = minimap.getBoundingClientRect();

      if (mapToPlane) {
        plane.centreOn(mapToPlane(at.clientX - box.left, at.clientY - box.top));
      }
    };
    centre(event);
    followPointer(centre, () => undefined);
  };

  const moveNodeView = (id: string) => {
    const shown = state.views.get(id);
    const at = state.positions[id];

    if (shown && at) {
      shown.view.style.transform = `translate(${at.x}px, ${at.y}px)`;
    }
  };

  const isFrameClosed = (frame: GraphFrame) => state.layout.collapsed[`frame:${frame.id}`] ?? false;

  const placeFrame = (id: string) => {
    const shown = state.frameViews.get(id);

    if (!shown) {
      return;
    }

    const boxes = shown.frame.nodes.flatMap((node) => {
      const at = state.positions[node];
      const measured = state.views.get(node)?.measure;

      return at ? [{ ...at, width: measured?.width ?? NODE_WIDTH, height: measured?.height ?? 0 }] : [];
    });

    if (boxes.length) {
      placeFrameView(shown.view, getFrameBox(boxes, isFrameClosed(shown.frame)));
    }
  };

  const getFrames = (drawn: ObjectGraph): GraphFrame[] => {
    let frames = framesByGraph.get(drawn);

    if (!frames) {
      frames = findGraphFrames(drawn);
      framesByGraph.set(drawn, frames);
    }
    return frames;
  };

  const layOut = (kept: Record<string, Point>): Record<string, Point> => {
    const drawn = state.graph!;
    const concepts = state.viewState.concepts.join();
    const isCarried = concepts === laidConcepts;

    laidConcepts = concepts;
    return placeFramedGraph(drawn, getFrames(drawn), {
      kept: isCarried ? kept : {},
      userPlaced: state.layout.positions,
      isFiltered: concepts !== '',
      isCollapsed,
      isExtended,
      isFrameClosed,
    });
  };

  const forgetDrawing = () => {
    state.views = new Map();
    state.portOwners = new Map();
    state.portsById = new Map();
    state.wiresByNode = new Map();
    state.wireViews = new Map();
    wireLayer.replaceChildren();
    state.frameViews = new Map();
    state.framesByNode = new Map();
  };

  const clearPlane = () => {
    forgetDrawing();
    world.replaceChildren(wireLayer);
  };

  const draw = () => {
    const graph = state.graph;

    if (!graph) {
      return;
    }
    if (state.viewState.level === 'overview') {
      clearPlane();
      return;
    }

    const restoreFocus = keepFocusedField(root);
    const wasFocusOnPlane = world.contains(document.activeElement);
    const keptWires = state.wireViews;

    forgetDrawing();
    minimapFrameColour = undefined;

    const frames = getFrames(graph);
    const hidden = new Set(frames.filter(isFrameClosed).flatMap((frame) => frame.nodes));
    const titles = new Map(graph.nodes.map((node) => [node.id, node.title]));

    for (const frame of frames) {
      state.frameViews.set(frame.id, {
        frame,
        view: createFrameView(frame, isFrameClosed(frame), frameHandlers, frame.nodes.map((id) => titles.get(id) ?? id)),
      });
      for (const id of frame.nodes) {
        state.framesByNode.set(id, frame.id);
      }
    }

    const nodeViews = graph.nodes.filter((node) => !hidden.has(node.id)).map((node) => {
      const collapsed = isCollapsed(node);
      const extended = isExtended(node);
      const measure = measureGraphNode(node, collapsed, extended);
      const text = { summary: describeNodeSummary(node, graph, state.sentFacts), portLabels: listPortLabels(node, state.sentFacts), inputValues: graph.inputValues };
      const drawnAs = `${collapsed}:${extended}:${extended ? Object.keys(graph.inputValues).length : 0}:${text.summary}:${Object.values(text.portLabels).join('|')}`;
      const view = keptViews.take(node, drawnAs, () => {
        const created = createNodeView(node, measure, collapsed, text, nodeHandlers);

        created.addEventListener('focusin', () => {
          if (!state.selected.has(node.id)) {
            setSelection([node.id]);
          }
        });
        created.addEventListener('click', () => inspect(node.id));
        return created;
      });

      state.views.set(node.id, { node, view, measure });
      for (const id of Object.keys(measure.ports)) {
        state.portOwners.set(id, node.id);
      }
      for (const row of listNodeRows(node)) {
        for (const port of row.ports) {
          state.portsById.set(port.id, port);
        }
      }
      return view;
    });

    keptViews.sweep();
    patchChildren(world, [wireLayer, ...nodeViews, ...[...state.frameViews.values()].map((each) => each.view)]);
    for (const id of state.views.keys()) {
      moveNodeView(id);
    }
    for (const id of state.frameViews.keys()) {
      placeFrame(id);
    }
    for (const wire of graph.wires) {
      const owner = state.portOwners.get(wire.from);

      if (!owner || !state.views.has(wire.to)) {
        continue;
      }
      for (const id of new Set([owner, wire.to])) {
        const wires = state.wiresByNode.get(id);

        if (wires) {
          wires.push(wire);
        } else {
          state.wiresByNode.set(id, [wire]);
        }
      }
      createWireView(wire, keptWires.get(wire.id));
      drawWire(wire);
    }
    setSelection(
      [...state.selected].filter((id) => state.views.has(id)),
      state.selectedWire && state.wireViews.has(state.selectedWire) ? state.selectedWire : undefined,
    );
    if (!restoreFocus() && wasFocusOnPlane) {
      viewport.focus({ preventScroll: true });
    }
    scheduleMinimap();
  };

  const frameHandlers = {
    toggle: (frame: GraphFrame) => {
      state.layout.collapsed = { ...state.layout.collapsed, [`frame:${frame.id}`]: !isFrameClosed(frame) };
      keepLayout();
      state.positions = layOut(state.positions);
      draw();
    },
    startDrag: (frame: GraphFrame, event: PointerEvent) => {
      const members = frame.nodes.filter((id) => state.positions[id]);
      const first = state.views.get(members[0])?.node ?? state.graph?.nodes.find((node) => node.id === members[0]);

      if (!first) {
        return;
      }
      setSelection(members);
      startNodeDrag(first, event);
    },
  };

  const reflowAfterResize = (node: GraphNode, oldHeight: number) => {
    state.positions = reflowColumn(state.positions, node.id, oldHeight, measureGraphNode(node, isCollapsed(node), isExtended(node)).height);
    for (const id of Object.keys(state.layout.positions)) {
      state.layout.positions[id] = state.positions[id] ?? state.layout.positions[id];
    }
  };

  const toggleCollapsed = (node: GraphNode): boolean => {
    const oldHeight = state.views.get(node.id)?.measure.height ?? 0;

    state.layout.collapsed = { ...state.layout.collapsed, [node.id]: !isCollapsed(node) };
    reflowAfterResize(node, oldHeight);
    keepLayout();
    draw();
    return isCollapsed(node);
  };

  const toggleExtended = (node: GraphNode) => {
    const oldHeight = state.views.get(node.id)?.measure.height ?? 0;

    Object.assign(state.layout, toggleNodeExtended(state.layout, node.id));
    reflowAfterResize(node, oldHeight);
    keepLayout();
    draw();
  };

  const setAllExtended = (isOn: boolean) => {
    const graph = state.graph;

    if (!graph) {
      return;
    }

    const nodes = [...graph.nodes].sort((a, b) => (state.positions[a.id]?.y ?? 0) - (state.positions[b.id]?.y ?? 0));
    const heights = new Map(nodes.map((node) => [node.id, state.views.get(node.id)?.measure.height ?? 0]));

    Object.assign(state.layout, planExtendAll(state.layout, graph.nodes.map((node) => node.id), isOn));
    for (const node of nodes) {
      reflowAfterResize(node, heights.get(node.id)!);
    }
    keepLayout();
    draw();
    scheduleMinimap();
  };

  const resetLayout = () => {
    state.layout = { positions: {}, collapsed: {}, extended: {}, sections: {}, expanded: [] };
    state.positions = {};
    state.pendingFit = true;
    postLayout();
    vscode.postMessage({ kind: 'expand', layoutKey: state.layoutKey, expanded: [] });
  };

  const applyMinimapChoice = () => {
    minimap.hidden = !state.viewState.isShowingMinimap || state.graph === undefined;
    if (minimap.hidden || !viewport.hidden) {
      measureMinimap();
    }
    scheduleMinimap();
  };

  return {
    postLayout,
    postPendingLayout,
    keepLayout,
    measureMinimap,
    scheduleMinimap,
    onMinimapDown,
    moveNodeView,
    placeFrame,
    layOut,
    clearPlane,
    draw,
    toggleCollapsed,
    toggleExtended,
    setAllExtended,
    resetLayout,
    applyMinimapChoice,
  };
};
