import { OBJECT_CONCEPTS } from '../../game/objects/objectConcepts';
import type { ObjectConcept } from '../../game/objects/objectConcepts';
import { l10n } from '../../core/l10n';
import { element } from '../shared/element';
import { createButton } from '../shared/createButton';
import { KEY_FOCUS, VIEW_FOCUS } from './menus';
import type { PageContext, ViewState } from './pageState';

export interface ToolbarContext extends PageContext {
  openPalette(concept?: ObjectConcept): void;
  openSearch(): void;
  toggleKey(): void;
  toggleViewMenu(): void;
  fitView(): void;
  zoomToLevel(level: number): void;
  chooseView(change: Partial<ViewState>): void;
  levelButtons: { overview: HTMLButtonElement; detail: HTMLButtonElement };
  backButton: HTMLButtonElement;
  onChipKey(event: KeyboardEvent): void;
  updateChipTabStop(focused?: HTMLElement): void;
}

export const buildToolbar = ({
  state,
  elements: { toolbar, heading, zoomLabel, detailBar, breadcrumb, conceptChips },
  vscode,
  openPalette,
  openSearch,
  toggleKey,
  toggleViewMenu,
  fitView,
  zoomToLevel,
  chooseView,
  levelButtons,
  backButton,
  onChipKey,
  updateChipTabStop,
}: ToolbarContext) => {
  const { viewState } = state;
  const levels = element('div', undefined, 'levels');
  const palette = createButton(l10n.t('Add…'), l10n.t('Search recipes, blocks and fields to add, such as a whole ability (Shift+A)'), () => openPalette());
  const search = createButton(l10n.t('Search…'), l10n.t('Find a node by its name, or by a field or value it writes (Ctrl+F)'), openSearch);
  const fit = createButton(l10n.t('Fit'), l10n.t('Fit the graph in view (F)'), () => fitView());
  const actual = createButton('100%', l10n.t('Zoom to 100% around the selection (0)'), () => zoomToLevel(1));
  const view = createButton(l10n.t('View ▾'), l10n.t('Snapping, sounds, the minimap and the layout'), toggleViewMenu);
  const key = createButton(l10n.t('Key'), l10n.t('What the colours, tags and marks mean, and the keys of this page'), toggleKey);
  const popOut = createButton('⧉', l10n.t('Pop out: open the graph in its own window, with more room for its nodes'), () => vscode.postMessage({ kind: 'popOut' }));

  palette.dataset.focus = 'palette';
  search.dataset.focus = 'search';
  view.dataset.focus = VIEW_FOCUS;
  key.dataset.focus = KEY_FOCUS;
  for (const button of [view, key]) {
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-expanded', 'false');
  }
  popOut.setAttribute('aria-label', l10n.t('Pop out'));
  levelButtons.overview.classList.add('level');
  levelButtons.detail.classList.add('level');
  levels.setAttribute('role', 'group');
  levels.setAttribute('aria-label', l10n.t('Level'));
  levels.append(levelButtons.overview, levelButtons.detail);
  for (const control of [fit, actual, zoomLabel, view]) {
    control.classList.add('plane-only');
  }

  for (const { concept, label } of OBJECT_CONCEPTS) {
    const chip = createButton(label, l10n.t('Show only the {0} nodes in Detail; choose several to show each', label.toLowerCase()), () =>
      chooseView({
        level: 'detail',
        concepts: viewState.concepts.includes(concept)
          ? viewState.concepts.filter((each) => each !== concept)
          : [...viewState.concepts, concept],
      }),
    );

    chip.dataset.concept = concept;
    chip.classList.add('chip');
    conceptChips.append(chip);
  }
  conceptChips.prepend(element('span', l10n.t('Show only:'), 'muted chips-label'));
  conceptChips.setAttribute('role', 'group');
  conceptChips.setAttribute('aria-label', l10n.t('Show only these concepts in Detail'));
  conceptChips.addEventListener('keydown', onChipKey);
  updateChipTabStop();
  breadcrumb.setAttribute('aria-label', l10n.t('Where Detail is focused'));
  detailBar.append(breadcrumb, conceptChips);
  toolbar.append(levels, palette, search, backButton, fit, actual, zoomLabel, view, key, popOut, heading);
};
