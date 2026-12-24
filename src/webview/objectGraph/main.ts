import { l10n } from '../../core/l10n';
import { createButton } from '../shared/createButton';
import type { FromObjectGraphPage, ObjectGraphMessage } from './protocol';
import type { GraphNode } from '../../game/objects/objectGraph';
import type { NodeViewHandlers } from './nodeView';
import { NO_FACTS } from '../../game/objects/objectFacts';
import { resolveDrawing } from './resolveDrawing';
import { getVsCodeApi } from '../shared/vscodeApi';
import { ZOOM_LIMITS, createPlane, getWheelZoomFactor } from '../shared/plane/plane';
import { createZoomControl, type ZoomControl } from '../shared/createZoomControl';
import { createPageElements, createPageState } from './pageState';
import { createEditQueue } from './editQueue';
import { createWires } from './wires';
import { createGraphViewFit } from './graphViewFit';
import { createPlacedNodes } from './placedNodes';
import { createDrawPlane } from './drawPlane';
import { createMenus } from './menus';
import { createWiring } from './wiring';
import { createPlaneDrags } from './planeDrags';
import { createLevels } from './levels';
import { buildToolbar } from './buildToolbar';
import { createKeyListener } from './keyListener';
import { isPowerRoot } from '../../game/objects/graphRoots';
import { chooseRootLevel } from './rootLevel';
import { createNavigation } from './navigation';
import { createInspector } from './inspector';
import { createPostRequest } from './postRequest';
import { createModuleDrop } from './moduleDrop';
import { readOverviewValue } from '../../game/objects/objectOverview';
import { createOwnershipBanner } from './ownershipBanner';
import { unpinNode } from './pinning';
import { createStructureEdits } from './structureEdits';
import { createContextMenu } from './contextMenu';

const vscode = getVsCodeApi<FromObjectGraphPage>();
const elements = createPageElements();
const { root, toolbar, detailBar, viewport, world, wireLayer, minimap, status, overviewHost, heading, emptyState } = elements;
const state = createPageState(vscode.getState());
const page = { state, elements, vscode };
const nodes = createPlacedNodes(state);

let zoomControl: ZoomControl | undefined;
const plane = createPlane(viewport, world, () => {
  zoomControl?.refresh();
  if (state.isShowingStartHint && state.graph) {
    state.isShowingStartHint = false;
    notify(levels.describeGraph(state.graph));
  }
  drawPlane.scheduleMinimap();
});

const editQueue = createEditQueue({ ...page, showNodeInDetail: (id) => levels.showNodeInDetail(id) });
const { notify, post } = editQueue;
const postRequest = createPostRequest({ ...page, ...editQueue });
const moduleDrop = createModuleDrop({ ...page, notify, moveModuleTo: (module, target, mode) => structure.moveModuleTo(module, target, mode) });
const wires = createWires({ ...page, plane, startWireDrag: (port, event) => wiring.startWireDrag(port, event) });
const viewFit = createGraphViewFit({ ...page, plane, nodes, notify, findPort: wires.findPort });
zoomControl = createZoomControl({
  getScale: () => plane.zoom,
  setScale: (scale, around) => (around ? plane.zoomAt(around.x, around.y, scale / plane.zoom) : viewFit.zoomToLevel(scale)),
  fit: () => viewFit.fitView(),
  min: ZOOM_LIMITS[0],
  max: ZOOM_LIMITS[1],
});
const writeTarget = createButton('', l10n.t('Choose the mod archive or folder new and changed definitions go into'), () => vscode.postMessage({ kind: 'writeTarget' }));
const showWriteTarget = () => {
  const mod = state.ownership?.mod;

  writeTarget.textContent = mod ? l10n.t('Writes to {0}', mod) : l10n.t('Choose where to write…');
  writeTarget.hidden = !state.sentGraph;
};

const setSelection = (ids: Iterable<string>, wire?: string) => {
  wires.setSelection(ids, wire);
  inspector.follow();
  structure.follow(state.selected);
};

const handlers: NodeViewHandlers = {
  toggleCollapsed: (node) => {
    if (!drawPlane.toggleCollapsed(node)) {
      navigation.revealNamesOf(node);
    }
  },
  toggleExtended: (node) => drawPlane.toggleExtended(node),
  writeRow: (node, row, text) => levels.writeValue(readOverviewValue(node, row, state.sentFacts, 'own'), 'here', text),
  inspectField: (node, row) => {
    if (state.selected.size !== 1 || !state.selected.has(node.id)) {
      setSelection([node.id]);
    }
    inspector.revealField(node.id, row?.line);
  },
  preview: (file) => vscode.postMessage({ kind: 'preview', candidates: file.candidates }),
  expand: (port) => navigation.reveal(port),
  pick: (port) => wiring.pickFor(port),
  unwire: (port) => wiring.unwire(port),
  startWireDrag: (port, event) => wiring.startWireDrag(port, event),
  startNodeDrag: (node, event) => drags.startNodeDrag(node, event),
  offerCopy: (node, reason) => menus.offerCopy(node, reason),
  zoomTo: (node) => viewFit.zoomToNode(node.id),
};

const drawPlane = createDrawPlane({
  ...page,
  plane,
  nodeHandlers: handlers,
  setSelection,
  inspect: (id) => inspector.open(id),
  createWireView: wires.createWireView,
  drawWire: wires.drawWire,
  startNodeDrag: (node, event) => drags.startNodeDrag(node, event),
});
const menus = createMenus({
  ...page,
  ...editQueue,
  postRequest,
  plane,
  fitReadable: viewFit.fitReadable,
  resetLayout: drawPlane.resetLayout,
  setAllExtended: drawPlane.setAllExtended,
  chooseView: (change) => levels.chooseView(change),
  redrawSent: () => levels.redrawSent(),
  applyMinimapChoice: drawPlane.applyMinimapChoice,
});
const wiring = createWiring({
  ...page,
  plane,
  post,
  notify,
  offerCopy: menus.offerCopy,
  closeMenu: menus.closeMenu,
  keepLayout: drawPlane.keepLayout,
  getPortPoint: wires.getPortPoint,
  setSelection,
  describeGraph: (shown) => levels.describeGraph(shown),
  postRequest,
});
const structure = createStructureEdits({
  ...page,
  plane,
  notify,
  setAwaitingDrawing: editQueue.setAwaitingDrawing,
  closeMenu: menus.closeMenu,
  dismissMenu: menus.dismissMenu,
  showMenu: menus.showMenu,
});
const contextMenu = createContextMenu({
  ...page,
  plane,
  notify,
  showMenu: menus.showMenu,
  closeMenu: menus.closeMenu,
  dismissMenu: menus.dismissMenu,
  structure,
  setSelection: (ids) => setSelection(ids),
  inspect: (id) => inspector.open(id),
  openAddMenu: menus.openAddMenu,
  openPalette: () => menus.openPalette(),
  offerCopy: (node) => menus.offerCopy(node),
  makeCopy: structure.makeCopy,
  confirmRemoveBlock: menus.confirmRemoveBlock,
  pickFor: (port) => wiring.pickFor(port),
  toggleCollapsed: handlers.toggleCollapsed,
  isCollapsed: (node) => state.layout.collapsed[node.id] ?? false,
  toggleExtended: (node) => drawPlane.toggleExtended(node),
  isExtended: (node) => state.layout.extended[node.id] ?? false,
  unpin: (node) => unpinNode(page, node),
});
const drags = createPlaneDrags({ ...page, ...wires, ...drawPlane, setSelection, plane, nodes, closeMenu: menus.closeMenu, moduleDrop });
const navigation = createNavigation({
  ...page,
  notify,
  setSelection,
  chooseView: (change) => levels.chooseView(change),
  redrawSent: () => levels.redrawSent(),
  getShowableGraph: () => levels.getShowableGraph(),
  centreNode: viewFit.centreNode,
  pulseNode: viewFit.pulseNode,
  loadPort: wiring.expand,
});
const levels = createLevels({ ...page, ...editQueue, ...drawPlane, ...menus, ...viewFit, ...navigation, setSelection });
const inspector = createInspector({
  ...page,
  ...editQueue,
  ...menus,
  plane,
  writeValue: levels.writeValue,
  keepLayout: drawPlane.keepLayout,
  openPalette: () => menus.openPalette(),
  showNodeInDetail: levels.showNodeInDetail,
  expand: handlers.expand,
  preview: handlers.preview,
});
const ownershipBanner = createOwnershipBanner({ ...page, ...editQueue });
const onKey = createKeyListener({
  ...page,
  ...menus,
  ...viewFit,
  ...drags,
  ...navigation,
  plane,
  notify,
  setSelection,
  findPort: wires.findPort,
  unwire: wiring.unwire,
  setAllExtended: drawPlane.setAllExtended,
  copyNode: () => structure.copyNode(),
  paste: () => structure.paste(),
  duplicate: () => structure.duplicate(),
  rename: () => structure.rename(),
  deleteDefinition: structure.deleteDefinition,
  openForSelection: contextMenu.openForSelection,
});

const isInField = (target: EventTarget | null) =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;

const findCardNode = (target: Element): GraphNode | undefined => {
  const card = target.closest<HTMLElement>('.node');

  return card ? state.views.get(card.dataset.node ?? '')?.node : undefined;
};

const isTextClipboard = (target: EventTarget | null) =>
  isInField(target) || (target instanceof Element && target.closest('.inspector, .picker') !== null) || String(window.getSelection() ?? '').trim() !== '';

const setUp = () => {
  wireLayer.setAttribute('class', 'wires');
  viewport.tabIndex = 0;
  viewport.setAttribute('role', 'application');
  viewport.setAttribute(
    'aria-label',
    l10n.t(
      'Object graph. Tab moves from node to node and the inspector shows the one selected; Enter goes into a node, the arrows move between its ports and Escape leaves it; on a node the arrows move the selected nodes; Enter on a port picks a name; Delete removes a selected wire or block; F fits the view.',
    ),
  );
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  minimap.setAttribute('aria-hidden', 'true');
  world.append(wireLayer);
  emptyState.hidden = true;
  viewport.append(world, minimap, emptyState, inspector.element);
  buildToolbar({ ...page, ...menus, ...viewFit, ...levels, ...navigation, zoomControl, writeTarget });
  drawPlane.applyMinimapChoice();
  root.replaceChildren(toolbar, detailBar, ownershipBanner.element, viewport, overviewHost, navigation.searchBar, status);

  viewport.addEventListener('pointerdown', drags.onBackgroundDown);
  viewport.addEventListener('scroll', () => {
    const { scrollLeft, scrollTop } = viewport;

    if (scrollLeft || scrollTop) {
      viewport.scrollLeft = 0;
      viewport.scrollTop = 0;
      plane.panBy(-scrollLeft, -scrollTop);
    }
  });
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
  const openMenuAt = (target: HTMLElement, x: number, y: number, node = findCardNode(target) ?? wiring.findNodeAt(x, y)) => {
    const bounds = viewport.getBoundingClientRect();
    const at = { x: x - bounds.left, y: y - bounds.top };

    if (!node) {
      contextMenu.open({}, at);
      return;
    }
    if (!state.selected.has(node.id)) {
      setSelection([node.id]);
    }
    contextMenu.open({ node, section: contextMenu.findSectionAt(node, target) }, at);
  };
  let rightPress: { target: HTMLElement; node?: GraphNode; x: number; y: number; isOpened: boolean } | undefined;

  viewport.addEventListener(
    'pointerdown',
    (event) => {
      const target = event.target as HTMLElement;

      rightPress =
        event.button === 2 && !isInField(target) && !target.closest('.picker, .inspector')
          ? { target, node: findCardNode(target), x: event.clientX, y: event.clientY, isOpened: false }
          : undefined;
    },
    true,
  );
  document.addEventListener(
    'pointerup',
    (event) => {
      const pressed = rightPress;

      if (event.button === 2 && pressed && !pressed.isOpened) {
        pressed.isOpened = true;
        openMenuAt(pressed.target, pressed.x, pressed.y, pressed.node);
      }
    },
    true,
  );
  viewport.addEventListener('contextmenu', (event) => {
    const target = event.target as HTMLElement;
    const pressed = rightPress;

    if (isInField(target) && !pressed) {
      return;
    }
    event.preventDefault();
    rightPress = undefined;
    if (pressed) {
      if (!pressed.isOpened) {
        pressed.isOpened = true;
        openMenuAt(pressed.target, pressed.x, pressed.y, pressed.node);
      }
      return;
    }
    if (!target.closest('.picker, .inspector')) {
      openMenuAt(target, event.clientX, event.clientY);
    }
  });
  document.addEventListener('copy', (event) => {
    if (isTextClipboard(event.target) || state.viewState.level !== 'detail' || !structure.getSelectedNode()) {
      return;
    }
    event.preventDefault();
    structure.copyNode();
  });
  document.addEventListener('paste', (event) => {
    if (isTextClipboard(event.target) || state.viewState.level !== 'detail' || !state.graph) {
      return;
    }
    event.preventDefault();
    structure.paste(event.clipboardData?.getData('text/plain') || undefined);
  });
  document.addEventListener('keydown', onKey);
  window.addEventListener('resize', () => {
    inspector.applyWidth();
    drawPlane.measureMinimap();
    drawPlane.scheduleMinimap();
  });
};

const receive = (data: ObjectGraphMessage): void => {
  if (data.kind === 'graphDelta') {
    const held = state.sentGraph && { graph: state.sentGraph, revision: state.revision, layoutKey: state.layoutKey };
    const graph = resolveDrawing(held, data);

    if (!graph) {
      vscode.postMessage({ kind: 'ready' });
      return;
    }
    receive({
      kind: 'graph',
      revision: data.revision,
      layoutKey: data.layoutKey,
      graph,
      layout: state.layout,
      facts: data.facts ?? state.sentFacts,
      ownership: data.ownership,
    });
    return;
  }
  if (data.kind !== 'names' && data.kind !== 'fields' && data.kind !== 'applied' && data.kind !== 'uses' && data.kind !== 'references' && data.kind !== 'definitionKinds' && data.kind !== 'definitionText') {
    editQueue.setAwaitingDrawing(false);
  }
  switch (data.kind) {
    case 'missing': {
      state.graph = undefined;
      state.sentGraph = undefined;
      state.ownership = undefined;
      ownershipBanner.show(undefined);
      showWriteTarget();
      state.queuedEdit = undefined;
      state.appliedEdit = undefined;
      menus.closeMenu();
      state.picker?.close();
      drawPlane.clearPlane();
      inspector.follow();
      heading.textContent = data.name;
      emptyState.textContent = l10n.t('{0} is no longer in its file. Undo in the text editor to bring it back, or close this panel.', data.name);
      emptyState.hidden = false;
      toolbar.inert = true;
      levels.showLevel();
      drawPlane.applyMinimapChoice();
      notify('');
      return;
    }
    case 'notice':
      notify(data.text);
      state.shownNotice = data.text;
      editQueue.postQueuedEdit();
      return;
    case 'applied':
      state.appliedEdit = data;
      return;
    case 'references':
      structure.receiveReferences(data);
      return;
    case 'uses':
      if (state.usesButton?.node === data.node && state.usesButton.button.isConnected) {
        state.usesButton.button.title += data.count === 1 ? l10n.t(' (1 definition names it)') : l10n.t(' ({0} definitions name it)', data.count);
      }
      return;
    case 'fields':
      state.fieldDescriptions.set(data.context, data.fields);
      if (state.describeFieldsOf?.context === data.context && state.menu) {
        state.describeFieldsOf.describe(data.fields);
      }
      inspector.follow();
      return;
    case 'definitionKinds':
      state.definitionKinds = data.kinds;
      return;
    case 'definitionText':
      wiring.showPreview(data.name, data.lines, data.path);
      return;
    case 'names':
      state.names.set(data.namespaces, { names: data.names, marks: data.marks });
      if (state.pickerKey === data.namespaces && state.pickerPort) {
        wiring.fillPicker(state.pickerPort, state.names.get(data.namespaces)!);
      }
      return;
    case 'graph': {
      state.names.clear();

      const isNewObject = data.layoutKey !== state.layoutKey;

      if (isNewObject) {
        state.fieldDescriptions.clear();
      }
      const isMenuClosed = state.menu !== undefined && (isNewObject || menus.hasMenuNodeMoved(data.graph));

      if (isMenuClosed && state.menu!.contains(document.activeElement)) {
        menus.dismissMenu();
      } else if (isMenuClosed) {
        menus.closeMenu();
      }

      state.revision = data.revision;
      state.sentGraph = data.graph;
      state.sentFacts = data.facts ?? NO_FACTS;
      state.ownership = data.ownership;
      ownershipBanner.show(data.ownership);
      showWriteTarget();
      ({ level: state.viewState.level, isOverviewSetAside: state.isOverviewSetAside } = chooseRootLevel(
        { level: state.viewState.level, isOverviewSetAside: state.isOverviewSetAside },
        data.graph.keyword,
      ));
      levels.levelButtons.overview.disabled = isPowerRoot(data.graph.keyword);
      if (isNewObject) {
        navigation.reset();
      }
      if (state.appliedEdit?.node) {
        navigation.revealPathTo(state.appliedEdit.node);
      }
      state.graph = levels.shapeGraph(data.graph);
      if (isNewObject) {
        drawPlane.postPendingLayout();
        state.layoutKey = data.layoutKey;
        state.layout = data.layout;
        state.positions = {};
        state.selected.clear();
        state.selectedWire = undefined;
        state.pendingFit = true;
      }

      const kept = Object.keys(state.positions).length ? state.positions : state.layout.positions;

      state.positions = drawPlane.layOut(kept);
      heading.textContent = `${state.graph.keyword} ${state.graph.name}`;
      emptyState.hidden = true;
      toolbar.inert = false;
      drawPlane.draw();
      levels.showLevel();
      drawPlane.applyMinimapChoice();

      const applied = state.appliedEdit;

      if (applied) {
        const made = state.viewState.level === 'overview' && applied.node && data.graph.nodes.some((node) => node.id === applied.node) ? applied.node : undefined;

        editQueue.confirmEdit(applied.text, applied.where, made);
        editQueue.flashEditedRow(applied);
        if (applied.node && state.views.has(applied.node)) {
          wires.setSelection([applied.node]);
          viewFit.pulseNode(applied.node);
        }
        state.appliedEdit = undefined;
      } else {
        notify(state.shownNotice ?? levels.describeGraph(state.graph));
      }
      state.shownNotice = undefined;
      if (isMenuClosed) {
        notify(l10n.t('The block moved in the text, so the open menu was closed; open it again'));
      }
      if (state.pendingFit) {
        state.pendingFit = false;
        viewFit.showFirstView();
      }
      if (state.loadingPort) {
        viewFit.revealLoaded(state.loadingPort);
        state.loadingPort = undefined;
      }
      editQueue.postQueuedEdit();
    }
  }
};

setUp();
window.addEventListener('message', ({ data }: MessageEvent<ObjectGraphMessage>) => receive(data));
vscode.postMessage({ kind: 'ready' });
vscode.postMessage({ kind: 'definitionKinds' });
