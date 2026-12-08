import { listNodeRows } from '../../game/objects/objectGraph';
import type { GraphNode, ObjectGraph } from '../../game/objects/objectGraph';
import type { ObjectGraphAction } from '../../game/objects/objectGraphEdits';
import type { Point } from '../../game/objects/objectGraphLayout';
import { OBJECT_CONCEPTS, keepConcepts } from '../../game/objects/objectConcepts';
import type { ObjectConcept } from '../../game/objects/objectConcepts';
import { buildOverview } from '../../game/objects/objectOverview';
import { l10n } from '../../core/l10n';
import { createButton } from '../shared/createButton';
import { keepFocusedField } from '../shared/keepFocusedField';
import { hideSounds } from './hideSounds';
import { listPaletteBlocks, listPaletteFields } from './paletteBlocks';
import { createOverview } from './overviewView';
import { keepOpenValueEditor } from './editableValue';
import { VALUE_FIELD_SUFFIX } from './valueEditor';
import { planValueWrite } from '../../game/objects/overviewEdits';
import type { WriteTarget } from '../../game/objects/overviewEdits';
import type { OverviewValue } from '../../game/objects/objectOverview';
import { describeDrawing } from './describeDrawing';
import { keepRevealed } from './detailFocus';
import type { PageContext, ViewState } from './pageState';

const OVERVIEW_STATUS = l10n.t('Click a value to change it, or Show in Detail to see how it is built.');

export interface LevelsContext extends PageContext {
  post(action: ObjectGraphAction, asked?: number): void;
  postRecipe(recipe: 'ability', words: string): void;
  postMacro(name: string, value: string, shownValue: string): void;
  notify(text: string): void;
  layOut(kept: Record<string, Point>): Record<string, Point>;
  draw(): void;
  applyMinimapChoice(): void;
  closeMenu(): void;
  openPalette(concept?: ObjectConcept): void;
  offerCopy(node: GraphNode, reason?: string): void;
  fitReadable(): void;
  setSelection(ids: Iterable<string>, wire?: string): void;
  rememberStep(): void;
  focusNode(id: string): GraphNode | undefined;
  showCrumbs(): void;
}

const describeCut = (shown: ObjectGraph) => {
  const parts = [
    shown.cut.nodes && l10n.t('the graph stopped at {0} nodes', shown.nodes.length),
    shown.cut.depth && l10n.t('names further out than the depth limit were not loaded'),
    shown.cut.users && l10n.t('{0} more definitions name {1} and are not drawn', shown.cut.users, shown.name),
  ].filter(Boolean);

  return parts.length ? l10n.t('Cut short: {0}. Ports marked + are not loaded.', parts.join('; ')) : '';
};

export const createLevels = ({
  state,
  elements: { root, toolbar, viewport, overviewHost, conceptChips },
  vscode,
  post,
  postRecipe,
  postMacro,
  notify,
  layOut,
  draw,
  applyMinimapChoice,
  closeMenu,
  openPalette,
  offerCopy,
  fitReadable,
  setSelection,
  rememberStep,
  focusNode,
  showCrumbs,
}: LevelsContext) => {
  const soundlessGraphs = new WeakMap<ObjectGraph, ObjectGraph>();

  const getSoundlessGraph = (sent: ObjectGraph): ObjectGraph => {
    let soundless = soundlessGraphs.get(sent);

    if (!soundless) {
      soundless = hideSounds(sent);
      soundlessGraphs.set(sent, soundless);
    }
    return soundless;
  };

  const getShowableGraph = (): ObjectGraph | undefined =>
    state.sentGraph && (state.viewState.isHidingSounds ? getSoundlessGraph(state.sentGraph) : state.sentGraph);

  const shapeGraph = (sent: ObjectGraph) => {
    const showable = state.viewState.isHidingSounds ? getSoundlessGraph(sent) : sent;

    return state.viewState.concepts.length ? keepConcepts(showable, new Set(state.viewState.concepts)) : keepRevealed(showable, state.revealedPorts);
  };

  const describeGraph = (shown: ObjectGraph) => {
    if (state.viewState.level === 'overview') {
      return OVERVIEW_STATUS;
    }

    const { sentGraph, viewState } = state;
    const hidden = sentGraph && viewState.isHidingSounds ? sentGraph.nodes.length - getSoundlessGraph(sentGraph).nodes.length : 0;
    const chosen = OBJECT_CONCEPTS.filter(({ concept }) => viewState.concepts.includes(concept)).map(({ label }) => label.toLowerCase());

    return (
      describeCut(shown) ||
      describeDrawing({
        nodes: shown.nodes.length,
        wires: shown.wires.length,
        hiddenSounds: hidden,
        concepts: chosen,
        hasPorts: shown.nodes.some((node) => listNodeRows(node).some((row) => row.ports.some((port) => !port.file))),
      })
    );
  };

  const redrawSent = () => {
    if (!state.sentGraph) {
      return;
    }
    state.graph = shapeGraph(state.sentGraph);
    state.positions = layOut(state.positions);
    draw();
    showLevel();
    applyMinimapChoice();
    notify(describeGraph(state.graph));
  };

  const chooseView = (change: Partial<ViewState>) => {
    if (change.level && change.level !== state.viewState.level) {
      rememberStep();
      setSelection([]);
      closeMenu();
      state.picker?.close();
    }
    Object.assign(state.viewState, change);
    vscode.setState(state.viewState);
    redrawSent();
  };

  const showNodeInDetail = (id: string): GraphNode | undefined => focusNode(id);

  const offerCopyInDetail = (value: { node: string; keyword: string }) => {
    const node = showNodeInDetail(value.node);

    if (node) {
      offerCopy(node, l10n.t("{0} is set in the game's files", value.keyword));
    }
  };

  const writeValue = (value: OverviewValue, target: WriteTarget, text: string) => {
    const planned = state.sentGraph ? planValueWrite(state.sentGraph, value, target, text) : undefined;

    if (planned?.kind === 'edit') {
      post(planned.action);
    } else if (planned?.kind === 'refused') {
      notify(planned.reason);
    } else if (planned?.kind === 'macro') {
      postMacro(planned.name, planned.value, planned.shownValue);
    }
  };

  const overviewHandlers = {
    open: (concept: ObjectConcept) => {
      chooseView({ level: 'detail', concepts: [concept] });
      fitReadable();
    },
    addAbility: () => postRecipe('ability', l10n.t('Adding an ability…')),
    add: (concept: ObjectConcept) => openPalette(concept),
    canAdd: (concept: ObjectConcept) =>
      Boolean(state.sentGraph && (listPaletteBlocks(state.sentGraph, concept).length || listPaletteFields(state.sentGraph, concept).length)),
    showNode: (id: string) => {
      showNodeInDetail(id);
    },
    reveal: (id: string) => vscode.postMessage({ kind: 'reveal', node: id }),
    write: writeValue,
    offerCopy: offerCopyInDetail,
  };

  const levelButtons = {
    overview: createButton(l10n.t('Overview'), l10n.t('One card per concept, in plain words, with the key values to change'), () => chooseView({ level: 'overview' })),
    detail: createButton(l10n.t('Detail'), l10n.t('The object, its blocks and what they name as nodes and wires, filtered by the concepts chosen'), () => {
      chooseView({ level: 'detail' });
      fitReadable();
    }),
  };

  const updateChipTabStop = (focused?: HTMLElement) => {
    const chips = [...conceptChips.querySelectorAll<HTMLButtonElement>('button')];
    const stop = focused ?? chips.find((chip) => chip.getAttribute('aria-pressed') === 'true') ?? chips[0];

    for (const chip of chips) {
      chip.tabIndex = chip === stop ? 0 : -1;
    }
  };

  const onChipKey = (event: KeyboardEvent) => {
    const chips = [...conceptChips.querySelectorAll<HTMLButtonElement>('button')];
    const at = chips.indexOf(event.target as HTMLButtonElement);
    const next =
      event.key === 'ArrowRight' ? at + 1 : event.key === 'ArrowLeft' ? at - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? chips.length - 1 : undefined;

    if (at < 0 || next === undefined) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();

    const chip = chips[(next + chips.length) % chips.length];

    updateChipTabStop(chip);
    chip.focus();
  };

  const showLevel = () => {
    const isGone = state.sentGraph === undefined;
    const isOverview = state.viewState.level === 'overview' && !isGone;

    root.classList.toggle('overview-level', isOverview);
    root.classList.toggle('object-gone', isGone);
    viewport.hidden = isOverview;
    overviewHost.hidden = !isOverview;
    levelButtons.overview.setAttribute('aria-pressed', String(isOverview));
    levelButtons.detail.setAttribute('aria-pressed', String(!isOverview && !isGone));
    for (const control of toolbar.querySelectorAll<HTMLButtonElement>('button.plane-only')) {
      control.disabled = isOverview;
    }
    showCrumbs();
    for (const chip of conceptChips.querySelectorAll<HTMLButtonElement>('button')) {
      chip.setAttribute('aria-pressed', String(state.viewState.concepts.includes(chip.dataset.concept as ObjectConcept)));
    }
    updateChipTabStop();
    if (isOverview) {
      const reopenEditor = keepOpenValueEditor(overviewHost);
      const restoreFocus = keepFocusedField(root);
      const focused = document.activeElement instanceof HTMLElement && overviewHost.contains(document.activeElement) ? document.activeElement.dataset.focus : undefined;
      overviewHost.replaceChildren(createOverview(buildOverview(state.sentGraph!, state.sentFacts), state.sentGraph!, overviewHandlers));
      if (!reopenEditor() && !restoreFocus() && focused?.endsWith(VALUE_FIELD_SUFFIX)) {
        overviewHost
          .querySelector<HTMLElement>(`[data-focus="${CSS.escape(focused.slice(0, -VALUE_FIELD_SUFFIX.length))}"]`)
          ?.focus({ preventScroll: true });
      }
    } else {
      overviewHost.replaceChildren();
    }
  };

  return {
    getShowableGraph,
    shapeGraph,
    describeGraph,
    redrawSent,
    chooseView,
    showLevel,
    showNodeInDetail,
    writeValue,
    levelButtons,
    updateChipTabStop,
    onChipKey,
  };
};
