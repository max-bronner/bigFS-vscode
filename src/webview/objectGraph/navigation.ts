import { listNodeRows } from '../../game/objects/objectGraph';
import type { GraphNode, GraphPort, ObjectGraph } from '../../game/objects/objectGraph';
import { OBJECT_CONCEPTS, assignConcepts } from '../../game/objects/objectConcepts';
import { findGraphFrames } from '../../game/objects/objectFrames';
import type { GraphFrame } from '../../game/objects/objectFrames';
import { l10n } from '../../core/l10n';
import { element } from '../shared/element';
import { createButton } from '../shared/createButton';
import { findFocusPath, listFocusCrumbs, listPathPorts, pushFocusStep } from './detailFocus';
import type { FocusStep } from './detailFocus';
import { findSearchHits } from './graphSearch';
import { createSearchBar } from './searchBar';
import type { PageContext, ViewState } from './pageState';

export interface NavigationContext extends PageContext {
  notify(text: string): void;
  setSelection(ids: Iterable<string>, wire?: string): void;
  chooseView(change: Partial<ViewState>): void;
  redrawSent(): void;
  getShowableGraph(): ObjectGraph | undefined;
  centreNode(id: string): void;
  pulseNode(target: string | undefined, describe?: (title: string) => string): void;
  loadPort(port: GraphPort): void;
}

export const createNavigation = ({
  state,
  elements: { root, toolbar, viewport, breadcrumb, detailBar },
  notify,
  setSelection,
  chooseView,
  redrawSent,
  getShowableGraph,
  centreNode,
  pulseNode,
  loadPort,
}: NavigationContext) => {
  let backStack: FocusStep[] = [];
  let focused: string | undefined;
  let isRestoring = false;
  const framesByGraph = new WeakMap<ObjectGraph, GraphFrame[]>();
  const conceptsByGraph = new WeakMap<ObjectGraph, ReturnType<typeof assignConcepts>>();

  const getFrames = (graph: ObjectGraph) => {
    let frames = framesByGraph.get(graph);

    if (!frames) {
      frames = findGraphFrames(graph);
      framesByGraph.set(graph, frames);
    }
    return frames;
  };

  const getConcepts = (graph: ObjectGraph) => {
    let concepts = conceptsByGraph.get(graph);

    if (!concepts) {
      concepts = assignConcepts(graph);
      conceptsByGraph.set(graph, concepts);
    }
    return concepts;
  };

  const backButton = createButton(l10n.t('Back'), l10n.t('Back to what was shown before (Alt+←)'), () => back());

  backButton.dataset.focus = 'back';

  const getStep = (): FocusStep =>
    state.viewState.level === 'overview'
      ? { level: 'overview' }
      : { level: 'detail', node: focused, revealed: [...state.revealedPorts], concepts: [...state.viewState.concepts] };

  const updateBack = () => {
    backButton.disabled = !backStack.length && state.viewState.level !== 'detail';
    backButton.hidden = backButton.disabled;
  };

  const rememberStep = () => {
    if (!isRestoring && state.sentGraph) {
      backStack = pushFocusStep(backStack, getStep());
      updateBack();
    }
  };

  const revealPathTo = (id: string) => {
    const graph = getShowableGraph();

    if (graph) {
      for (const port of listPathPorts(graph, findFocusPath(graph, id))) {
        state.revealedPorts.add(port);
      }
    }
  };

  const focusNode = (id: string): GraphNode | undefined => {
    const graph = getShowableGraph();

    if (!graph || !graph.nodes.some((node) => node.id === id)) {
      return undefined;
    }
    rememberStep();
    revealPathTo(id);
    focused = graph.nodes[0]?.id === id ? undefined : id;

    const concept = getConcepts(graph).get(id);
    const { concepts } = state.viewState;
    const isLeftOut = graph.nodes[0].id !== id && !(concept && concepts.includes(concept));

    chooseView({ level: 'detail', concepts: concepts.length && isLeftOut ? [] : concepts });

    const node = state.views.get(id)?.node;

    if (node) {
      setSelection([id]);
      centreNode(id);
      pulseNode(id);
    }
    return node;
  };

  const back = () => {
    const step = backStack.pop() ?? (state.viewState.level === 'detail' ? { level: 'overview' as const } : undefined);

    if (!step) {
      return;
    }
    isRestoring = true;
    try {
      if (step.level === 'overview') {
        chooseView({ level: 'overview' });
      } else {
        state.revealedPorts = new Set(step.revealed);
        focused = step.node;
        chooseView({ level: 'detail', concepts: [...step.concepts] });
        if (step.node && state.views.has(step.node)) {
          setSelection([step.node]);
          centreNode(step.node);
        } else {
          setSelection([]);
        }
      }
    } finally {
      isRestoring = false;
    }
    updateBack();
    if (!(document.activeElement instanceof HTMLElement) || !document.activeElement.getClientRects().length) {
      (state.viewState.level === 'detail' ? viewport : backButton.disabled ? root.querySelector<HTMLElement>('button.level') : backButton)?.focus({
        preventScroll: true,
      });
    }
  };

  const reveal = (port: GraphPort) => {
    const graph = getShowableGraph();
    const sent = graph?.nodes.flatMap((node) => listNodeRows(node).flatMap((row) => row.ports)).find((each) => each.id === port.id);

    state.revealedPorts.add(port.id);
    if (sent?.target) {
      redrawSent();
      pulseNode(sent.target, (title) => l10n.t('Showing {0}', title));
    } else {
      loadPort(port);
    }
  };

  const revealNamesOf = (node: GraphNode) => {
    const sent = getShowableGraph()?.nodes.find((each) => each.id === node.id);
    const ports = sent ? listNodeRows(sent).flatMap((row) => row.ports.filter((port) => port.target && !state.revealedPorts.has(port.id))) : [];

    if (sent?.kind !== 'definition' || !ports.length) {
      return;
    }
    for (const port of ports) {
      state.revealedPorts.add(port.id);
    }
    redrawSent();
  };

  const placeSearch = () => {
    search.element.style.top = `${toolbar.offsetHeight + (detailBar.hidden ? 0 : detailBar.offsetHeight) + 6}px`;
  };

  const showCrumbs = () => {
    updateBack();

    const graph = getShowableGraph();

    detailBar.hidden = state.viewState.level !== 'detail' || !graph;
    if (search.isOpen) {
      placeSearch();
    }
    if (detailBar.hidden || !graph) {
      breadcrumb.replaceChildren();
      return;
    }

    const isFocused = focused !== undefined && state.views.has(focused);
    const path = isFocused ? findFocusPath(graph, focused!) : [graph.nodes[0].id];
    const chosen = OBJECT_CONCEPTS.filter(({ concept }) => state.viewState.concepts.includes(concept)).map(({ label }) => label);
    const concept = isFocused ? OBJECT_CONCEPTS.find((each) => each.concept === getConcepts(graph).get(focused!))?.label : chosen.join(' + ');
    const crumbs = listFocusCrumbs(graph, path, getFrames(graph), concept || undefined);
    const items = crumbs.flatMap((crumb, at) => {
      const isLast = at === crumbs.length - 1;
      const item = crumb.node && !isLast
        ? createButton(crumb.label, l10n.t('Focus on {0}', crumb.label), () => focusNode(crumb.node!))
        : element('span', crumb.label, isLast ? 'crumb current' : 'crumb muted');

      item.classList.add('crumb');
      if (isLast) {
        item.setAttribute('aria-current', 'location');
      }
      return at ? [element('span', '›', 'crumb-separator'), item] : [item];
    });

    breadcrumb.replaceChildren(...items);
    breadcrumb.title = crumbs.map((crumb) => crumb.label).join(' › ');
  };

  const search = createSearchBar({
    find: (query) => {
      const graph = getShowableGraph();

      return graph ? findSearchHits(graph, query) : [];
    },
    show: (hit) => {
      if (focusNode(hit.node)) {
        notify(hit.match);
      }
    },
    onClose: () => (state.viewState.level === 'detail' ? viewport : root.querySelector<HTMLElement>('[data-focus="search"]'))?.focus({ preventScroll: true }),
  });

  const openSearch = () => {
    placeSearch();
    search.open();
  };

  const reset = () => {
    backStack = [];
    focused = undefined;
    state.revealedPorts = new Set();
    updateBack();
  };

  return {
    backButton,
    searchBar: search.element,
    rememberStep,
    revealPathTo,
    focusNode,
    back,
    reveal,
    revealNamesOf,
    showCrumbs,
    openSearch,
    stepSearch: (direction: 1 | -1) => (search.isOpen ? search.step(direction) : openSearch()),
    reset,
  };
};
