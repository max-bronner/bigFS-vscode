import { OBJECT_CONCEPTS } from '../../game/objects/objectConcepts';
import type { ObjectConcept } from '../../game/objects/objectConcepts';
import { l10n } from '../../core/l10n';
import { element } from '../shared/element';
import { createButton } from '../shared/createButton';
import { createActionMenu } from '../shared/createActionMenu';
import { KEY_FOCUS, LAYOUT_FOCUS, VIEW_FOCUS } from './menus';
import type { ZoomControl } from '../shared/createZoomControl';
import type { PageContext, ViewState } from './pageState';

export interface ToolbarContext extends PageContext {
  openPalette(concept?: ObjectConcept): void;
  openSearch(): void;
  toggleKey(): void;
  toggleViewMenu(): void;
  toggleLayoutMenu(): void;
  zoomControl: ZoomControl;
  writeTarget: HTMLButtonElement;
  chooseView(change: Partial<ViewState>): void;
  levelButtons: { overview: HTMLButtonElement; detail: HTMLButtonElement };
  backButton: HTMLButtonElement;
}

export const buildToolbar = ({
  state,
  elements: { toolbar, heading, detailBar, breadcrumb, conceptChips },
  vscode,
  openPalette,
  openSearch,
  toggleKey,
  toggleViewMenu,
  toggleLayoutMenu,
  zoomControl,
  writeTarget,
  chooseView,
  levelButtons,
  backButton,
}: ToolbarContext) => {
  const { viewState } = state;
  const levels = element('div', undefined, 'levels');
  const palette = createButton(l10n.t('Add…'), l10n.t('Search recipes, blocks and fields to add, such as a whole ability (Shift+A)'), () => openPalette());
  const search = createButton(l10n.t('Search…'), l10n.t('Find a node by its name, or by a field or value it writes (Ctrl+F)'), openSearch);
  const layout = createButton(l10n.t('Layout ▾'), l10n.t('Expand or collapse every node, or put them back where they started'), toggleLayoutMenu);
  const view = createButton(l10n.t('View ▾'), l10n.t('Snapping, sounds and the minimap'), toggleViewMenu);
  const key = createButton(l10n.t('Key'), l10n.t('What the colours, tags and marks mean, and the keys of this page'), toggleKey);
  const popOut = createButton('⧉', l10n.t('Pop out: open the graph in its own window, with more room for its nodes'), () => vscode.postMessage({ kind: 'popOut' }));

  palette.dataset.focus = 'palette';
  search.dataset.focus = 'search';
  view.dataset.focus = VIEW_FOCUS;
  layout.dataset.focus = LAYOUT_FOCUS;
  key.dataset.focus = KEY_FOCUS;
  for (const button of [view, layout, key]) {
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-expanded', 'false');
  }
  popOut.setAttribute('aria-label', l10n.t('Pop out'));
  levelButtons.overview.classList.add('level');
  levelButtons.detail.classList.add('level');
  levels.setAttribute('role', 'group');
  levels.setAttribute('aria-label', l10n.t('Level'));
  levels.append(levelButtons.overview, levelButtons.detail);
  for (const control of [zoomControl.button, layout, view]) {
    control.classList.add('plane-only');
  }

  const describeShown = () => {
    const shown = OBJECT_CONCEPTS.filter(({ concept }) => viewState.concepts.includes(concept));

    return shown.length === 0
      ? l10n.t('Show: all')
      : shown.length === 1
        ? l10n.t('Show: {0}', shown[0].label)
        : l10n.t('Show: {0} kinds', shown.length);
  };
  const showMenu = createActionMenu(describeShown(), l10n.t('Show only the nodes of some concepts in Detail; tick several to show each'), () => [
    {
      label: l10n.t('All'),
      isChecked: !viewState.concepts.length,
      keepsOpen: true,
      onSelect: () => {
        chooseView({ level: 'detail', concepts: [] });
        showMenu.setLabel(describeShown());
      },
    },
    ...OBJECT_CONCEPTS.map(({ concept, label }, at) => ({
      label,
      isChecked: viewState.concepts.includes(concept),
      isSeparated: at === 0,
      keepsOpen: true,
      onSelect: () => {
        chooseView({
          level: 'detail',
          concepts: viewState.concepts.includes(concept) ? viewState.concepts.filter((each) => each !== concept) : [...viewState.concepts, concept],
        });
        showMenu.setLabel(describeShown());
      },
    })),
  ]);

  showMenu.panel.classList.add('show-menu');
  conceptChips.append(showMenu.element);
  breadcrumb.setAttribute('aria-label', l10n.t('Where Detail is focused'));
  detailBar.append(breadcrumb, conceptChips);
  writeTarget.classList.add('write-target');
  toolbar.append(levels, palette, search, backButton, zoomControl.element, layout, view, key, popOut, heading, writeTarget);
};
