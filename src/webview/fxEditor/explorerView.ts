import { l10n } from '../../core/l10n';
import type { CatalogueEffect } from '../../game/fx/listCatalogueEffects';
import { element } from '../shared/element';
import { MAX_EXPLORER_ROWS, createEffectMap, listExplorerRows, listPathsBelow, toEffectKey } from './listExplorerRows';
import type { ExplorerRow } from './listExplorerRows';
import { post, state } from './page';

const ROW_HEIGHT = 20;
const OVERSCAN = 10;

export const createExplorerView = (root: HTMLElement) => {
  let effects: CatalogueEffect[] = [];
  let byKey = createEffectMap(effects);
  let rows: ExplorerRow[] = [];
  const open = new Set<string>();
  let usedBy: { kind: CatalogueEffect['kind']; name: string } | undefined;

  let wanted: { kind: CatalogueEffect['kind']; name: string } | undefined;
  let selected: string | undefined;

  const head = element('div', undefined, 'explorer-head');
  const filter = element('input', undefined, 'explorer-filter');
  const openAll = element('button', '⊞');
  const closeAll = element('button', '⊟');
  const scope = element('button', undefined, 'explorer-scope');
  const list = element('div', undefined, 'explorer-list');
  const space = element('div', undefined, 'explorer-space');
  const menu = element('div', undefined, 'explorer-menu');

  filter.type = 'search';
  filter.placeholder = l10n.t('Search effects');
  openAll.title = l10n.t('Open everything');
  closeAll.title = l10n.t('Close everything');
  openAll.setAttribute('aria-label', openAll.title);
  closeAll.setAttribute('aria-label', closeAll.title);
  scope.hidden = true;
  menu.hidden = true;
  menu.setAttribute('role', 'menu');
  head.append(filter, openAll, closeAll);
  list.append(space);
  list.setAttribute('role', 'tree');
  list.setAttribute('aria-label', l10n.t('All effects'));
  root.append(head, scope, list, menu);

  const listRoots = (): CatalogueEffect[] => {
    const wanted = filter.value.trim().toLowerCase();
    const users = usedBy && toEffectKey(usedBy);

    return effects.filter(
      (effect) => (!users || effect.uses.some((each) => toEffectKey(each) === users)) && (!wanted || effect.name.toLowerCase().includes(wanted)),
    );
  };

  const isShown = (row: ExplorerRow) => {
    const shown = state.effect?.definitions.find((each) => each.id === state.effect!.root);

    if (!shown || shown.kind !== row.kind || shown.name.toLowerCase() !== row.name.toLowerCase()) {
      return false;
    }
    return !selected?.endsWith(toEffectKey(row)) || selected === row.path;
  };

  const setOpen = (paths: readonly string[], isOpen: boolean) => {
    paths.forEach((path) => (isOpen ? open.add(path) : open.delete(path)));
    refresh();
  };

  const closeBelow = (path: string) => setOpen([...open].filter((each) => each === path || each.startsWith(`${path}>`)), false);

  const showMenu = (row: ExplorerRow, x: number, y: number) => {
    const item = (label: string, run: () => void) => {
      const button = element('button', label);

      button.setAttribute('role', 'menuitem');
      button.addEventListener('click', () => {
        menu.hidden = true;
        run();
      });
      return button;
    };

    menu.replaceChildren(
      item(l10n.t('Open in the editor'), () => post({ kind: 'openEffect', effectKind: row.kind, name: row.name })),
      item(l10n.t('Duplicate as new'), () => post({ kind: 'createEffect', choice: { source: 'existing', effectKind: row.kind, name: row.name, isSharing: false } })),
      item(l10n.t('Open everything below'), () => setOpen(listPathsBelow(row.path, byKey), true)),
      item(l10n.t('Close everything below'), () => closeBelow(row.path)),
      item(l10n.t('Show what uses it'), () => {
        usedBy = { kind: row.kind, name: row.name };
        filter.value = '';
        list.scrollTop = 0;
        refresh();
      }),
    );
    menu.hidden = false;
    menu.style.left = `${Math.min(x, window.innerWidth - menu.offsetWidth - 4)}px`;
    menu.style.top = `${Math.min(y, window.innerHeight - menu.offsetHeight - 4)}px`;
    menu.querySelector('button')!.focus();
  };

  const createRow = (row: ExplorerRow, at: number): HTMLElement => {
    const view = element('div', undefined, 'explorer-row');
    const twisty = element('span', row.isParent ? (row.isOpen ? '▾' : '▸') : '', 'outline-twisty');
    const name = element('span', row.name, 'outline-label');

    view.style.top = `${at * ROW_HEIGHT}px`;
    view.style.paddingLeft = `${4 + row.depth * 12}px`;
    view.tabIndex = 0;
    view.setAttribute('role', 'treeitem');
    view.setAttribute('aria-level', String(row.depth + 1));
    if (row.isParent) {
      view.setAttribute('aria-expanded', String(row.isOpen));
    }
    view.classList.toggle('selected', isShown(row));
    view.classList.toggle('missing', row.isMissing);
    view.title = row.isMissing ? l10n.t('{0} is not defined', row.name) : row.name;
    view.append(twisty, element('span', row.kind === 'fxList' ? '☰' : '✦', 'outline-icon'), name);
    if (row.isLoop) {
      view.append(element('span', l10n.t('loop'), 'outline-relation'));
    }
    twisty.addEventListener('click', (event) => {
      event.stopPropagation();
      if (row.isParent) {
        setOpen([row.path], !row.isOpen);
      }
    });
    view.addEventListener('click', () => {
      if (!row.isMissing) {
        selected = row.path;
        post({ kind: 'openEffect', effectKind: row.kind, name: row.name });
        draw();
      }
    });
    view.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !row.isMissing) {
        post({ kind: 'openEffect', effectKind: row.kind, name: row.name });
      } else if (row.isParent && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
        event.preventDefault();
        setOpen([row.path], event.key === 'ArrowRight');
        list.querySelector<HTMLElement>(`[data-path="${CSS.escape(row.path)}"]`)?.focus();
      }
    });
    view.dataset.path = row.path;
    view.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      showMenu(row, event.clientX, event.clientY);
    });
    return view;
  };

  const draw = () => {
    const from = Math.max(0, Math.floor(list.scrollTop / ROW_HEIGHT) - OVERSCAN);
    const to = Math.min(rows.length, Math.ceil((list.scrollTop + list.clientHeight) / ROW_HEIGHT) + OVERSCAN);

    space.replaceChildren(...rows.slice(from, to).map((row, at) => createRow(row, from + at)));
  };

  const refresh = () => {
    rows = listExplorerRows(listRoots(), byKey, open);
    scope.hidden = !usedBy;
    scope.textContent = usedBy ? l10n.t('Used by: {0} ×', usedBy.name) : '';
    space.style.height = `${rows.length * ROW_HEIGHT}px`;
    draw();
    if (rows.length >= MAX_EXPLORER_ROWS) {
      scope.hidden = false;
      scope.textContent = l10n.t('Only the first {0} rows are listed: search to narrow them', MAX_EXPLORER_ROWS);
    } else if (!rows.length) {
      scope.hidden = false;
      scope.textContent = filter.value.trim()
        ? l10n.t('No effect matches {0}', filter.value.trim())
        : l10n.t('No effects in this load order yet. + New effect in the toolbar makes one.');
    }
  };

  const showWanted = () => {
    if (!wanted || !list.clientHeight || !byKey.has(toEffectKey(wanted))) {
      return;
    }

    const key = toEffectKey(wanted);

    wanted = undefined;
    usedBy = undefined;
    filter.value = '';
    selected = key;
    listPathsBelow(key, byKey).forEach((path) => open.add(path));
    refresh();
    list.scrollTop = Math.max(0, rows.findIndex((row) => row.path === key) * ROW_HEIGHT - ROW_HEIGHT * 2);
    draw();
  };

  filter.addEventListener('input', () => {
    list.scrollTop = 0;
    refresh();
  });
  openAll.addEventListener('click', () => setOpen(listRoots().flatMap((effect) => listPathsBelow(toEffectKey(effect), byKey)), true));
  closeAll.addEventListener('click', () => {
    open.clear();
    refresh();
  });
  scope.addEventListener('click', () => {
    usedBy = undefined;
    refresh();
  });
  list.addEventListener('scroll', () => {
    menu.hidden = true;
    draw();
  });
  window.addEventListener('pointerdown', (event) => {
    if (!menu.contains(event.target as Node)) {
      menu.hidden = true;
    }
  });
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      menu.hidden = true;
    }
  });
  new ResizeObserver(() => {
    showWanted();
    draw();
  }).observe(list);

  return {
    head,
    show(next: CatalogueEffect[]) {
      effects = next;
      byKey = createEffectMap(effects);
      refresh();
      showWanted();
    },
    reveal(effect: { kind: CatalogueEffect['kind']; name: string }) {
      wanted = effect;
      showWanted();
    },
    showSelection: draw,
  };
};
