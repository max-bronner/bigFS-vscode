import { l10n } from '../../core/l10n';
import { createButton } from '../shared/createButton';
import { adoptStyle } from '../shared/adoptStyle';
import { element } from '../shared/element';
import { openChoiceMenu } from '../shared/plane/choiceMenu';
import { followPointer } from '../shared/followPointer';
import { createMinimapView } from '../shared/plane/minimapView';
import { openNamePicker } from '../shared/plane/namePicker';
import type { NamePicker } from '../shared/plane/namePicker';
import { createNodeDrags } from '../shared/plane/nodeDrags';
import { createPalette } from '../shared/plane/palette';
import type { PaletteEntry } from '../shared/plane/palette';
import { ZOOM_LIMITS, createPlane, getWheelZoomFactor } from '../shared/plane/plane';
import type { Point } from '../shared/plane/plane';
import type { PlacedNode, PlaneNodes } from '../shared/plane/planeNodes';
import { openPopover, placePopover } from '../shared/plane/popover';
import { createViewFit } from '../shared/plane/viewFit';
import { createZoomControl, type ZoomControl } from '../shared/createZoomControl';
import { SVG_NAMESPACE, getWirePath } from '../shared/plane/wirePath';
import { createWireProbe } from '../shared/plane/wireProbe';
import { createStateSlot } from '../shared/createStateSlot';
import { getVsCodeApi } from '../shared/vscodeApi';
import { listAddChoices } from './addMenu';
import type { AddChoice } from './addMenu';
import { buildEffectNodes, findSelectedNode, getNodeSelection } from './buildEffectNodes';
import type { EffectNode, EffectNodeRow, EffectNodes, EffectPort, WiredReference } from './buildEffectNodes';
import { NODE_HUES, PORT_HUES, createEffectCard } from './createEffectCard';
import type { EffectCardActions } from './createEffectCard';
import { layoutEffectNodes } from './layoutEffectNodes';
import type { NodeSize } from './layoutEffectNodes';
import { NODES_STYLE } from './nodesStyle';
import { edit, findDefinition, requestNames, select, state } from './page';
import type { Selection } from './page';
import { planNamePick, planWireDrop } from './planWireDrop';
import { openTexturePicker } from './texturePicker';

export type AddAction = Exclude<AddChoice, { heading: string }>;

export interface NodesViewOptions {
  say(text: string, isError?: boolean): void;
  runAddChoice(choice: AddAction): void;
}

const KEPT_EFFECTS = 40;

const OPENING_ZOOM = 0.75;

const OPENING_MARGIN = 48;

const NARROW_CLEAR_WIDTH = 600;

const DRAG_THRESHOLD = 4;

type KeptPositions = Record<string, Record<string, [number, number]>>;

const keptPositions = createStateSlot(getVsCodeApi<unknown>(), 'nodePositions');

const readKeptPositions = (): KeptPositions => (keptPositions.getState() as KeptPositions | undefined) ?? {};

const keepPositions = (root: string, moved?: ReadonlyMap<string, Point>) => {
  const all = { ...readKeptPositions() };
  const earlier = all[root];

  delete all[root];
  if (moved) {
    all[root] = { ...earlier, ...Object.fromEntries([...moved].map(([id, { x, y }]) => [id, [Math.round(x), Math.round(y)] as [number, number]])) };
  }

  const roots = Object.keys(all);

  roots.slice(0, Math.max(0, roots.length - KEPT_EFFECTS)).forEach((each) => delete all[each]);
  keptPositions.setState(all);
};

export const createNodesView = (root: HTMLElement, { say, runAddChoice }: NodesViewOptions) => {
  adoptStyle(NODES_STYLE);

  const view = element('div', undefined, 'fx-nodes');
  const viewport = element('div', undefined, 'viewport');
  const world = element('div', undefined, 'world');
  const wireLayer = document.createElementNS(SVG_NAMESPACE, 'svg');
  const minimap = element('canvas', undefined, 'minimap');
  const bar = element('div', undefined, 'fx-plane-bar');
  const empty = element('div', l10n.t('Open an FXList or particle system to edit it'), 'fx-plane-empty');

  wireLayer.setAttribute('class', 'wires');
  viewport.tabIndex = 0;
  viewport.setAttribute('aria-label', l10n.t('Nodes of the effect'));
  world.append(wireLayer);
  viewport.append(world, bar, minimap, empty);
  view.append(viewport);
  root.append(view);

  let graph: EffectNodes | undefined;
  let minimapColours = new Map<string, string>();
  let isShown = false;
  let isDirty = true;
  let drawnRoot: string | undefined;
  let selectedWire: string | undefined;
  let isSelectingHere = false;
  let followed: { definition: string; index: number } | undefined;
  let floating: { close(): void } | undefined;
  let picker: { picker: NamePicker; references: WiredReference } | undefined;
  let covered = { width: 0, height: 0 };
  const selected = new Set<string>();
  const cards = new Map<string, HTMLElement>();
  const sizes = new Map<string, NodeSize>();
  const positions = new Map<string, Point>();
  const portOffsets = new Map<string, Point>();
  const wireLines = new Map<string, SVGPathElement>();
  const ports = new Map<string, EffectPort>();

  let zoom: ZoomControl | undefined;
  const plane = createPlane(viewport, world, () => {
    zoom?.refresh();
    scheduleMinimap();
  });
  const planeNodes: PlaneNodes = {
    list: () => [...cards.keys()].flatMap((id) => planeNodes.find(id) ?? []),
    find(id) {
      const card = cards.get(id);
      const at = positions.get(id);
      const size = sizes.get(id);

      return card && at && size ? ({ id, view: card, ...at, ...size } satisfies PlacedNode) : undefined;
    },
  };
  const viewFit = createViewFit({ plane, viewport, nodes: planeNodes, selected });

  zoom = createZoomControl({
    getScale: () => plane.zoom,
    setScale: (scale, around) => (around ? plane.zoomAt(around.x, around.y, scale / plane.zoom) : viewFit.zoomToLevel(scale)),
    fit: () => viewFit.fitView(),
    min: ZOOM_LIMITS[0],
    max: ZOOM_LIMITS[1],
  });
  const probeWires = createWireProbe(wireLayer, plane);

  const closeFloating = () => {
    floating?.close();
    floating = undefined;
  };

  const toViewportPixels = (clientX: number, clientY: number): Point => {
    const box = viewport.getBoundingClientRect();

    return { x: clientX - box.left, y: clientY - box.top };
  };

  const getPortPoint = (port: EffectPort): Point | undefined => {
    const at = positions.get(port.definition);
    const offset = portOffsets.get(port.id);

    return at && offset && { x: at.x + offset.x, y: at.y + offset.y };
  };

  const drawWires = () => {
    for (const wire of graph?.wires ?? []) {
      const line = wireLines.get(wire.id);
      const port = ports.get(wire.id);
      const from = port && getPortPoint(port);
      const to = positions.get(wire.to);

      if (line && from && to) {
        line.setAttribute('d', getWirePath(from, { x: to.x, y: to.y + 15 }, Math.min(positions.get(wire.from)?.y ?? to.y, to.y)));
      }
    }
  };

  const minimapView = createMinimapView(
    minimap,
    plane,
    () =>
      planeNodes.list().map((node) => ({
        x: node.x,
        y: node.y,
        width: node.width,
        height: node.height,
        color: minimapColours.get(node.id) ?? `hsl(${NODE_HUES.stub} 45% 50%)`,
      })),
    () => isShown && graph !== undefined,
  );
  const scheduleMinimap = minimapView.schedule;

  window.addEventListener('resize', () => {
    minimapView.measure();
    scheduleMinimap();
  });

  const markSelection = () => {
    for (const [id, card] of cards) {
      card.classList.toggle('selected', selected.has(id));
      for (const row of card.querySelectorAll<HTMLElement>('.fx-node-row')) {
        row.classList.toggle('selected', selected.has(id) && row.dataset.block !== undefined && Number(row.dataset.block) === state.selection?.block);
      }
    }
    for (const [id, line] of wireLines) {
      line.classList.toggle('selected', id === selectedWire);
    }
  };

  const selectHere = (selection: Selection | undefined) => {
    isSelectingHere = true;
    select(selection);
    isSelectingHere = false;
  };

  const setSelection = (ids: Iterable<string>, wire?: string) => {
    selected.clear();
    for (const id of ids) {
      selected.add(id);
    }
    selectedWire = wire;

    const [first] = selected;

    if (!wire && graph) {
      const chosen = first === undefined ? undefined : getNodeSelection(graph, first);
      const isKept = chosen?.block === undefined && chosen?.definition === state.selection?.definition;

      if (!isKept) {
        selectHere(chosen);
      }
    }
    markSelection();
  };

  const followSelection = () => {
    const id = graph && findSelectedNode(graph, state.selection);

    selected.clear();
    selectedWire = undefined;
    if (id) {
      selected.add(id);
    }
    markSelection();
    return id;
  };

  const selectRow = (node: EffectNode, row: EffectNodeRow) => {
    if (node.definition && row.block !== undefined) {
      selectHere({ definition: node.definition, block: row.block });
      markSelection();
    }
  };

  const openPicker = (port: EffectPort, references: WiredReference, at: Point) => {
    closeFloating();
    requestNames(references);

    const opened = openNamePicker(
      viewport,
      at,
      l10n.t('Pick a name for {0}', port.field),
      (name) => {
        const action = planNamePick(port, name);

        if (action) {
          edit(action);
        }
      },
      () => {
        picker = undefined;
        floating = undefined;
      },
      port.name ? { current: port.name } : {},
    );

    picker = { picker: opened, references };
    floating = opened;
    if (state.names.get(references)?.length) {
      opened.setNames(state.names.get(references)!);
    }
  };

  const dropWire = (port: EffectPort, node: EffectNode | undefined, clientX: number, clientY: number) => {
    const outcome = planWireDrop(port, node);
    const at = toViewportPixels(clientX, clientY);

    switch (outcome.kind) {
      case 'edit':
        edit(outcome.action);
        break;
      case 'refused':
        say(outcome.reason, true);
        break;
      case 'choose':
        closeFloating();
        floating = openChoiceMenu(
          viewport,
          at,
          outcome.title,
          outcome.choices.map((choice) => ({
            label: choice.label,
            tooltip: choice.tooltip,
            run: () => (choice.kind === 'edit' ? edit(choice.action) : openPicker(port, choice.references, at)),
          })),
          () => (floating = undefined),
        );
        break;
    }
  };

  const findNodeAt = (clientX: number, clientY: number): EffectNode | undefined => {
    const card = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('.fx-node');

    return card ? graph?.nodes.find((node) => node.id === card.dataset.id) : undefined;
  };

  const startWireDrag = (port: EffectPort, event: PointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    closeFloating();

    const from = getPortPoint(port);
    const draft = document.createElementNS(SVG_NAMESPACE, 'path');
    const start = { x: event.clientX, y: event.clientY };
    let hasMoved = false;
    let marked: HTMLElement | undefined;

    const unmark = () => marked?.classList.remove('drop-target', 'drop-refused');

    draft.setAttribute('class', 'fx-wire draft');
    wireLayer.append(draft);
    view.classList.add('wiring');
    followPointer(
      (moved) => {
        hasMoved ||= Math.hypot(moved.clientX - start.x, moved.clientY - start.y) > DRAG_THRESHOLD;
        if (!hasMoved || !from) {
          return;
        }
        draft.setAttribute('d', getWirePath(from, plane.toPlane(moved.clientX, moved.clientY)));

        const node = findNodeAt(moved.clientX, moved.clientY);
        const card = node && cards.get(node.id);

        if (card !== marked) {
          unmark();
          marked = card;
          card?.classList.add(planWireDrop(port, node).kind === 'refused' ? 'drop-refused' : 'drop-target');
        }
      },
      (ended, isCancelled) => {
        unmark();
        draft.remove();
        view.classList.remove('wiring');
        if (!isCancelled) {
          dropWire(port, hasMoved ? findNodeAt(ended.clientX, ended.clientY) : undefined, ended.clientX, ended.clientY);
        }
      },
    );
  };

  const startRowDrag = (node: EffectNode, row: EffectNodeRow, line: HTMLElement, card: HTMLElement, event: PointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    selectRow(node, row);

    const siblings = [...card.querySelectorAll<HTMLElement>('.fx-node-row[data-nugget-index]')];
    const startY = event.clientY;
    let isDragging = false;
    let target: number | undefined;

    const clearMarks = () => siblings.forEach((each) => each.classList.remove('drop-before', 'drop-after'));

    followPointer(
      (moved) => {
        if (!isDragging && Math.abs(moved.clientY - startY) < DRAG_THRESHOLD) {
          return;
        }
        isDragging = true;
        line.classList.add('dragging');
        clearMarks();

        const below = siblings.find((each) => {
          const box = each.getBoundingClientRect();

          return moved.clientY < box.top + box.height / 2;
        });
        const marked = below ?? siblings[siblings.length - 1];
        const index = Number(marked.dataset.nuggetIndex);

        target = below ? (index > row.nuggetIndex! ? index - 1 : index) : index;
        marked.classList.add(below ? 'drop-before' : 'drop-after');
      },
      (_ended, isCancelled) => {
        line.classList.remove('dragging');
        clearMarks();
        if (!isCancelled && isDragging && target !== undefined && target !== row.nuggetIndex && node.definition && row.block !== undefined) {
          followed = { definition: node.definition, index: target };
          edit({ kind: 'moveNugget', definition: node.definition, line: row.block, index: target });
        }
      },
    );
  };

  const drags = createNodeDrags({
    plane,
    viewport,
    background: [world, wireLayer],
    nodes: planeNodes,
    selected,
    getPosition: (id) => positions.get(id),
    setSelection,
    isSnapping: () => false,
    placeNode(id, at) {
      positions.set(id, at);

      const card = cards.get(id);

      if (card) {
        card.style.left = `${at.x}px`;
        card.style.top = `${at.y}px`;
      }
    },
    onMoved() {
      drawWires();
      scheduleMinimap();
    },
    closeMenu: closeFloating,
    findWireAt: (clientX, clientY) => probeWires(clientX, clientY, wireLines),
  });

  const startCardDrag = (node: EffectNode, event: PointerEvent) => {
    closeFloating();
    viewport.focus({ preventScroll: true });
    drags.startNodeDrag(node.id, event, {
      end: ({ hasMoved, isCancelled, from }) => {
        if (hasMoved && isCancelled) {
          drags.moveSelection(0, 0, from);
        } else if (hasMoved && graph) {
          keepPositions(graph.root, new Map([...selected].flatMap((id) => (positions.has(id) ? [[id, positions.get(id)!] as const] : []))));
        }
      },
    });
  };

  const cardActions: EffectCardActions = {
    pullWire: startWireDrag,
    dragRow: startRowDrag,
    pressRow(node, row, event) {
      startCardDrag(node, event);
      selectRow(node, row);
    },
    pressCard(node, event) {
      startCardDrag(node, event);
      if (node.definition && state.selection?.block !== undefined) {
        selectHere({ definition: node.definition });
        markSelection();
      }
    },
    pickTexture(node, button) {
      const { definition, textureField } = node;

      if (!definition || !textureField) {
        return;
      }
      selectHere({ definition });
      followSelection();
      openTexturePicker({
        anchor: button,
        definition,
        current: node.texture,
        onPick: (name) => edit({ kind: 'setField', definition, ...textureField, value: name }),
      });
    },
    zoomTo: (node) => viewFit.zoomToNode(node.id),
  };

  const measurePorts = () => {
    portOffsets.clear();
    for (const [id, card] of cards) {
      const box = card.getBoundingClientRect();
      const at = positions.get(id);

      if (!at) {
        continue;
      }
      for (const dot of card.querySelectorAll<HTMLElement>('.fx-port')) {
        const dotBox = dot.getBoundingClientRect();

        portOffsets.set(dot.dataset.port!, {
          x: (dotBox.left + dotBox.width / 2 - box.left) / plane.zoom,
          y: (dotBox.top + dotBox.height / 2 - box.top) / plane.zoom,
        });
      }
    }
  };

  const render = () => {
    if (!isShown) {
      isDirty = true;
      return;
    }
    isDirty = false;
    closeFloating();
    graph = state.effect ? buildEffectNodes(state.effect) : undefined;
    minimapColours = new Map((graph?.nodes ?? []).map((node) => [node.id, `hsl(${NODE_HUES[node.kind]} 45% 50%)`]));
    minimapView.readThemeAgain();
    for (const card of cards.values()) {
      card.remove();
    }
    cards.clear();
    sizes.clear();
    positions.clear();
    ports.clear();
    wireLines.forEach((line) => line.remove());
    wireLines.clear();
    empty.hidden = !!graph;
    minimap.hidden = !graph;
    minimapView.measure();
    if (!graph) {
      return;
    }
    for (const node of graph.nodes) {
      const card = createEffectCard(node, node.id === graph.root, cardActions);

      cards.set(node.id, card);
      world.append(card);
      [...node.rows.flatMap((row) => row.port ?? []), ...node.ports].forEach((port) => ports.set(port.id, port));
    }
    for (const [id, card] of cards) {
      sizes.set(id, { width: card.offsetWidth, height: card.offsetHeight });
    }

    const laidOut = layoutEffectNodes(graph, sizes);
    const kept = readKeptPositions()[graph.root] ?? {};

    for (const [id, card] of cards) {
      const at = kept[id] ? { x: kept[id][0], y: kept[id][1] } : (laidOut.get(id) ?? { x: 0, y: 0 });

      positions.set(id, at);
      card.style.left = `${at.x}px`;
      card.style.top = `${at.y}px`;
    }
    measurePorts();
    for (const wire of graph.wires) {
      const line = document.createElementNS(SVG_NAMESPACE, 'path');

      line.setAttribute('class', `fx-wire${wire.isMissing ? ' missing' : graph.nodes.find((node) => node.id === wire.to)?.stub ? ' cutoff' : ''}`);
      line.style.setProperty('--hue', String(PORT_HUES[ports.get(wire.id)!.references]));
      wireLayer.append(line);
      wireLines.set(wire.id, line);
    }
    drawWires();

    if (followed) {
      const moved = findDefinition(followed.definition)?.nuggets[followed.index];

      if (moved) {
        selectHere({ definition: followed.definition, block: moved.line });
      }
      followed = undefined;
    }
    followSelection();
    if (drawnRoot !== graph.root) {
      drawnRoot = graph.root;
      viewFit.fitView();
      if (plane.zoom < OPENING_ZOOM) {
        plane.showAt(positions.get(graph.root)!, OPENING_ZOOM, OPENING_MARGIN);
        if (covered.width && viewport.clientWidth - covered.width < NARROW_CLEAR_WIDTH) {
          plane.panBy(0, covered.height);
        }
      }
    }
    scheduleMinimap();
  };

  const relayout = createButton(l10n.t('Lay out'), l10n.t('Lay the nodes out again by depth, forgetting where they were dragged'), () => {
    if (graph) {
      keepPositions(graph.root);
      drawnRoot = undefined;
      render();
    }
  });
  bar.append(zoom.element, relayout);

  const openPalette = () => {
    const definition = findDefinition(state.selection?.definition ?? state.effect?.root);

    if (!definition) {
      return;
    }
    closeFloating();

    let group = '';
    const entries = listAddChoices(definition, state.selection?.block).flatMap((choice): PaletteEntry[] => {
      if ('heading' in choice) {
        group = choice.heading;
        return [];
      }
      return [{ label: choice.label, detail: choice.title ?? group, group, run: () => runAddChoice(choice) }];
    });
    const box = createPalette(entries, l10n.t('Add to {0}', definition.name), l10n.t('Search nuggets, modules and templates'), () => closeFloating());
    const popover = openPopover(box, {
      host: viewport,
      place: (size) =>
        placePopover(size, { x: (viewport.clientWidth - size.width) / 2, y: 40 }, { left: 0, top: 0, width: viewport.clientWidth, height: viewport.clientHeight }),
      focus: box.querySelector('input') ?? undefined,
      onDismiss: () => closeFloating(),
    });

    floating = popover;
  };

  viewport.addEventListener('pointerdown', (event) => drags.onBackgroundDown(event));
  viewport.addEventListener(
    'wheel',
    (event) => {
      if ((event.target as HTMLElement).closest('.picker')) {
        return;
      }
      event.preventDefault();
      plane.zoomAt(event.clientX, event.clientY, getWheelZoomFactor(event));
    },
    { passive: false },
  );
  viewport.addEventListener('keydown', (event) => {
    if (event.target !== viewport) {
      return;
    }
    if (event.key.toLowerCase() === 'a' && event.shiftKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      openPalette();
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && selectedWire) {
      const port = ports.get(selectedWire);

      event.preventDefault();
      if (port?.isEditable && port.name !== undefined) {
        edit({ kind: 'setField', definition: port.definition, ...port.place });
      }
    }
  });

  return {
    refresh: render,
    setShown(shown: boolean) {
      isShown = shown;
      if (!shown) {
        closeFloating();
        return;
      }
      minimapView.measure();
      if (isDirty) {
        render();
      } else {
        followSelection();
        scheduleMinimap();
      }
    },
    showSelection() {
      if (!isShown || isSelectingHere) {
        return;
      }
      const id = followSelection();

      if (id) {
        viewFit.pulseNode(id);
      }
    },
    setCovered({ width, height }: { width: number; height: number }) {
      covered = { width, height };
      plane.reserveRight('preview', width);
    },
    showNames() {
      if (picker) {
        picker.picker.setNames(state.names.get(picker.references) ?? []);
      }
    },
  };
};
