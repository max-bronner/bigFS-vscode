import { openMenu } from '../shared/popupMenu';
import { l10n } from '../../core/l10n';
import { byId } from './dom';
import { parentPath, pathChain } from './focus';
import { describeHidden, listLayerRows, signLayerRows } from './layerRows';
import { describeHover } from './describeHover';
import type { LayerRow } from './layerRows';
import { itemMenu, reorderDepths, toggleFlag } from './itemCommands';
import { enterPath, revealRow, selectPath } from './navigation';
import { getSelectedPaths, isOnTimeline, setSelection, toggleSelection } from './selection';
import { currentPlayer } from './stage';
import { movie, state } from './state';

const panel = byId('layers');
const filter = byId<HTMLInputElement>('filter');

const open = new Set<string>(['']);
let signature: string | undefined;
let marked: string | undefined;
let rows: LayerRow[] = [];

const ICONS = {
  hidden: '<svg viewBox="0 0 16 16"><path d="M1 8s2.5-4.5 7-4.5S15 8 15 8s-2.5 4.5-7 4.5S1 8 1 8Z"/><circle cx="8" cy="8" r="2"/><path class="slash" d="M2.5 13.5 13.5 2.5"/></svg>',
  locked: '<svg viewBox="0 0 16 16"><rect x="3.5" y="7" width="9" height="6.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg>',
};

const createToggle = (flag: keyof typeof ICONS, path: string): HTMLElement => {
  const button = document.createElement('span');
  const isOn = state[flag].has(path);

  button.className = `layer-flag${isOn ? ' on' : ''}`;
  button.dataset.flag = flag;
  button.setAttribute('role', 'button');
  button.setAttribute('aria-pressed', String(isOn));
  button.title =
    flag === 'hidden'
      ? l10n.t('Hide in the editor; the movie is not changed')
      : l10n.t('Lock, so the stage does not pick or move it; the movie is not changed');
  button.innerHTML = ICONS[flag];
  return button;
};

const createRow = (row: LayerRow): HTMLElement => {
  const element = document.createElement('div');
  const caret = document.createElement('span');
  const name = document.createElement('span');
  const detail = document.createElement('span');

  element.className = 'row layer' + (row.isHidden ? ' hidden-layer' : '') + (row.isImported ? ' imported' : '');
  element.dataset.path = row.path;
  element.setAttribute('role', 'treeitem');
  element.tabIndex = -1;
  element.style.paddingLeft = `${4 + row.level * 12}px`;
  element.title = [row.id >= 0 ? describeHover(movie(), row.movie, row.id, row.level ? row.name : undefined) : row.name, describeHidden(row)]
    .filter(Boolean)
    .join('\n');
  caret.className = 'caret';
  caret.textContent = row.hasChildren ? (row.isOpen ? '▾' : '▸') : '';
  name.className = 'row-name';
  name.textContent = row.name;
  detail.className = 'row-detail';
  detail.textContent = row.detail;
  element.append(caret, name, detail);
  if (row.level && !row.reveal) {
    element.append(createToggle('locked', row.path), createToggle('hidden', row.path));
  }
  return element;
};

const mark = () => {
  let selected: HTMLElement | undefined;
  const picked = new Set(getSelectedPaths());

  for (const each of panel.querySelectorAll<HTMLElement>('.layer')) {
    const path = each.dataset.path!;
    const isSelected = picked.has(path);

    each.classList.toggle('selected', isSelected);
    each.classList.toggle('scope', each.dataset.path === state.entered);
    each.setAttribute('aria-selected', String(isSelected));
    if (path === state.inspected) {
      selected = each;
    }
    for (const flag of each.querySelectorAll<HTMLElement>('.layer-flag')) {
      const isOn = state[flag.dataset.flag as keyof typeof ICONS].has(path);

      flag.classList.toggle('on', isOn);
      if (flag.dataset.flag === 'hidden') {
        each.classList.toggle('editor-hidden', isOn);
      }
      flag.setAttribute('aria-pressed', String(isOn));
    }
  }
  if (marked !== state.inspected) {
    marked = state.inspected;
    selected?.scrollIntoView({ block: 'nearest' });
  }
};

export const showLayers = (): void => {
  if (panel.hidden || !state.movie) {
    return;
  }
  if (state.inspected !== undefined && state.inspected !== marked) {
    pathChain(state.inspected).slice(0, -1).forEach((path) => open.add(path));
  }
  rows = listLayerRows(currentPlayer().root, movie(), (path) => open.has(path), filter.value.trim());

  const next = signLayerRows(rows);

  if (next !== signature) {
    const scroll = panel.scrollTop;

    signature = next;
    panel.replaceChildren(...rows.map(createRow));
    panel.scrollTop = scroll;
  }
  mark();
};

const pick = (row: LayerRow) => (row.reveal ? revealRow(row.reveal) : selectPath(row.path));

const enter = (row: LayerRow) => {
  if (row.reveal) {
    revealRow(row.reveal);
  }
  enterPath(row.reveal?.path ?? row.path);
};

const toggle = (path: string, on = !open.has(path)) => {
  if (on) {
    open.add(path);
  } else {
    open.delete(path);
  }
  showLayers();
};

let dragged: { from: string; over?: string } | undefined;

const rowOf = (event: Event) => (event.target as HTMLElement).closest<HTMLElement>('.layer');

const canDrop = (from: string, to: string): boolean => {
  const [a, b] = [currentPlayer().find(from), currentPlayer().find(to)];

  return from !== to && isOnTimeline(a) && isOnTimeline(b) && a.parent === b.parent;
};

const markDrop = (path: string | undefined) => {
  for (const each of panel.querySelectorAll<HTMLElement>('.layer')) {
    each.classList.toggle('drop', each.dataset.path === path);
  }
};

panel.addEventListener('mousedown', (event) => {
  const target = event.target as HTMLElement;
  const row = rowOf(event);

  if (!row || event.button !== 0) {
    return;
  }

  const path = row.dataset.path!;
  const found = rows.find((each) => each.path === path);
  const flag = target.closest<HTMLElement>('.layer-flag');

  event.preventDefault();
  window.getSelection()?.removeAllRanges();
  row.focus({ preventScroll: true });
  if (flag) {
    toggleFlag(state[flag.dataset.flag as keyof typeof ICONS], [path]);
  } else if (target.classList.contains('caret')) {
    toggle(path);
  } else if (found && !found.reveal && (event.shiftKey || event.ctrlKey || event.metaKey)) {
    toggleSelection(path);
    selectPath(state.inspected);
  } else if (found && event.detail >= 2) {
    enter(found);
  } else if (found) {
    marked = found.reveal?.path ?? path;
    pick(found);
    dragged = found.reveal ? undefined : { from: path };
  }
});

panel.addEventListener('mousemove', (event) => {
  if (dragged) {
    const over = rowOf(event)?.dataset.path;

    dragged.over = over && canDrop(dragged.from, over) ? over : undefined;
    markDrop(dragged.over);
  }
});

window.addEventListener('mouseup', () => {
  if (dragged?.over) {
    reorderDepths(dragged.from, dragged.over);
  }
  dragged = undefined;
  markDrop(undefined);
});

panel.addEventListener('contextmenu', (event) => {
  const path = rowOf(event)?.dataset.path;
  const row = rows.find((each) => each.path === path);

  event.preventDefault();
  if (!row?.level) {
    setSelection([]);
    selectPath(undefined);
  } else if (row.reveal) {
    revealRow(row.reveal);
  } else if (!getSelectedPaths().includes(row.path)) {
    setSelection([row.path]);
    selectPath(row.path);
  }
  openMenu(itemMenu(), { x: event.clientX, y: event.clientY }, panel);
});

panel.addEventListener('keydown', (event) => {
  const at = rows.findIndex((row) => row.path === state.inspected);
  const row = rows[at];
  const go = (next: LayerRow | undefined) => next && pick(next);
  const actions: Record<string, () => void> = {
    ArrowDown: () => go(rows[at + 1]),
    ArrowUp: () => go(rows[Math.max(0, at - 1)]),
    ArrowRight: () => row && toggle(row.path, true),
    ArrowLeft: () => (row?.isOpen ? toggle(row.path, false) : row && selectPath(parentPath(row.path))),
    Enter: () => row && enter(row),
  };
  const action = actions[event.key];

  if (action) {
    event.preventDefault();
    event.stopPropagation();
    action();
    panel.querySelector<HTMLElement>('.layer.selected')?.focus();
  }
});
