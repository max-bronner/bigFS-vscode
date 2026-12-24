import { l10n } from '../../core/l10n';
import { createMenuAction } from '../shared/createActionMenu';
import { element } from '../shared/element';
import { followPointer } from '../shared/followPointer';
import { buildOutline, listShownRows } from './buildOutline';
import type { OutlineRelation, OutlineRow } from './buildOutline';
import { edit, findDefinition, select, state } from './page';
import { getNuggetState, onPlayedChange, toggleMute, toggleSolo } from './timeline';
import type { EffectAction } from '../../game/fx/composedEffectEdits';

export const NUGGET_ICONS: Record<string, string> = {
  particlesystem: '✦',
  sound: '♪',
  lightpulse: '☀',
  viewshake: '≋',
  camerashakervolume: '≋',
  terrainscorch: '◉',
  dynamicdecal: '▣',
  fxlistatbonepos: '↳',
  attachedmodel: '⬡',
  tracer: '⟶',
  laser: '⟶',
  rayeffect: '⟶',
  tintdrawable: '◐',
  buffnugget: '⇧',
  evaevent: '!',
  fxparticlesysbonenugget: '✧',
};

const RELATION_LABELS: Record<OutlineRelation, () => string> = {
  started: () => '',
  nested: () => l10n.t('runs'),
  slave: () => l10n.t('slave'),
  attached: () => l10n.t('per particle'),
  event: () => l10n.t('on event'),
  bone: () => l10n.t('at bone'),
};

const getIcon = (row: OutlineRow): string => {
  if (row.kind === 'nugget') {
    return NUGGET_ICONS[row.keyword?.toLowerCase() ?? ''] ?? '•';
  }
  if (row.kind === 'module') {
    return '▫';
  }

  const definition = findDefinition(row.definition);

  return row.kind === 'link' ? '⤷' : definition?.kind === 'fxList' ? '☰' : '✺';
};

const folded = new Set<string>();
const seen = new Set<string>();
let followed: { definition: string; index: number } | undefined;
let rows: OutlineRow[] = [];
let shown: OutlineRow[] = [];

const isSelected = (row: OutlineRow) =>
  row.kind !== 'link' && state.selection?.definition === row.definition && state.selection?.block === row.block;

const moveNugget = (row: OutlineRow, index: number) => {
  if (row.block === undefined || row.nuggetIndex === undefined || index === row.nuggetIndex) {
    return;
  }
  followed = { definition: row.definition, index };
  edit({ kind: 'moveNugget', definition: row.definition, line: row.block, index });
};

const removeRow = (row: OutlineRow) => {
  if (row.block === undefined) {
    return;
  }
  edit(row.kind === 'nugget' ? { kind: 'removeNugget', definition: row.definition, line: row.block } : { kind: 'removeModule', definition: row.definition, line: row.block });
};

const makeUnique = (row: OutlineRow) => {
  if (row.via) {
    edit({ kind: 'makeUnique', definition: row.via.definition, block: row.via.block, field: row.via.field, line: row.via.line });
  }
};

const findUniqueAction = (row: OutlineRow): EffectAction | undefined => {
  const nugget = findDefinition(row.definition)?.nuggets.find((each) => each.line === row.block);
  const field = nugget?.fields.find((each) => each.references.some((reference) => reference.target));

  return nugget && field && { kind: 'makeUnique', definition: row.definition, block: nugget.line, field: field.name, line: field.line };
};

let rowMenu: HTMLElement | undefined;

const closeRowMenu = () => {
  rowMenu?.remove();
  rowMenu = undefined;
};

const showRowMenu = (row: OutlineRow, x: number, y: number) => {
  closeRowMenu();

  const menu = element('div', undefined, 'outline-menu');
  const unique = findUniqueAction(row);
  const add = (label: string, run: () => void, isDisabled = false, title?: string) =>
    menu.append(createMenuAction({ label, onSelect: run, isDisabled, ...(title ? { title } : {}) }, closeRowMenu));

  menu.setAttribute('role', 'menu');
  add(l10n.t('Duplicate'), () => edit({ kind: 'duplicateNugget', definition: row.definition, line: row.block! }));
  add(l10n.t('Delete'), () => removeRow(row));
  add(l10n.t('Make unique'), () => edit(unique!), !unique, l10n.t('Give this layer a copy of its particle system, to change it alone'));
  menu.addEventListener('keydown', (event) => {
    const items = [...menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);

    event.stopPropagation();
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      items[(at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    } else if (event.key === 'Escape') {
      closeRowMenu();
    }
  });
  document.body.append(menu);
  menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - menu.offsetWidth - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - menu.offsetHeight - 4))}px`;
  menu.querySelector('button')?.focus();
  rowMenu = menu;
};

const findRootNugget = (row: OutlineRow): number | undefined => (row.kind === 'nugget' && row.definition === state.effect?.root ? row.nuggetIndex : undefined);

const createActions = (row: OutlineRow): HTMLElement => {
  const actions = element('span', undefined, 'outline-actions');
  const add = (text: string, title: string, run: (event: MouseEvent) => void, className?: string) => {
    const button = element('button', text, className);

    button.title = title;
    button.setAttribute('aria-label', title);
    button.tabIndex = -1;
    button.addEventListener('pointerdown', (event) => event.stopPropagation());
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      run(event);
    });
    actions.append(button);
    return button;
  };
  const index = findRootNugget(row);

  if (index !== undefined) {
    const { isMuted, isSolo } = getNuggetState(index);

    add('M', l10n.t('Mute this layer in the preview'), () => toggleMute(index), 'outline-mute').setAttribute('aria-pressed', String(isMuted));
    add('S', l10n.t('Play this layer alone in the preview'), () => toggleSolo(index), 'outline-solo').setAttribute('aria-pressed', String(isSolo));
    actions.classList.toggle('is-set', isMuted || isSolo);
  }
  if (row.via) {
    add('⧉', l10n.t('Make unique: copy {0} for this place only', row.label), () => makeUnique(row));
  }
  if (row.kind === 'nugget') {
    add('⋯', l10n.t('Duplicate, delete or make unique'), (event) => showRowMenu(row, event.clientX, event.clientY), 'outline-more');
  } else if (row.kind === 'module') {
    add('🗑', l10n.t('Remove the module'), () => removeRow(row), 'outline-remove');
  }
  return actions;
};

export const createOutlineView = (root: HTMLElement, onNewEffect: () => void) => {
  const list = element('div', undefined, 'outline');

  const empty = element('div', undefined, 'outline-empty');
  const start = element('button', l10n.t('+ New effect'));

  start.type = 'button';
  start.addEventListener('click', onNewEffect);
  empty.append(element('div', l10n.t('Make a new effect, or pick one in the explorer')), start);

  list.tabIndex = 0;
  list.setAttribute('role', 'tree');
  list.setAttribute('aria-label', l10n.t('Outline of the effect'));
  root.append(list);

  const selectRow = (row: OutlineRow | undefined) => {
    if (row) {
      select(row.kind === 'link' ? { definition: row.definition } : { definition: row.definition, ...(row.block === undefined ? {} : { block: row.block }) });
    }
  };

  const toggle = (row: OutlineRow) => {
    if (!folded.delete(row.key)) {
      folded.add(row.key);
    }
    render();
  };

  const startDrag = (row: OutlineRow, line: HTMLElement, event: PointerEvent) => {
    const siblings = shown.filter((each) => each.kind === 'nugget' && each.definition === row.definition);
    const startY = event.clientY;
    let isDragging = false;
    let target: number | undefined;

    const clearMarks = () => list.querySelectorAll('.drop-before, .drop-after').forEach((each) => each.classList.remove('drop-before', 'drop-after'));
    const move = (moved: PointerEvent) => {
      if (!isDragging && Math.abs(moved.clientY - startY) < 4) {
        return;
      }
      isDragging = true;
      line.classList.add('dragging');
      clearMarks();

      const over = siblings
        .map((sibling) => ({ sibling, box: list.querySelector<HTMLElement>(`[data-key="${CSS.escape(sibling.key)}"]`)?.getBoundingClientRect() }))
        .filter((each) => each.box);
      const below = over.find(({ box }) => moved.clientY < box!.top + box!.height / 2);
      const after = below ? undefined : over[over.length - 1];
      const marked = below ?? after;

      if (!marked) {
        return;
      }

      const index = marked.sibling.nuggetIndex!;

      target = below ? (index > row.nuggetIndex! ? index - 1 : index) : index;
      list.querySelector(`[data-key="${CSS.escape(marked.sibling.key)}"]`)?.classList.add(below ? 'drop-before' : 'drop-after');
    };
    const end = (_ended: PointerEvent, isCancelled: boolean) => {
      line.classList.remove('dragging');
      clearMarks();
      if (!isCancelled && isDragging && target !== undefined) {
        moveNugget(row, target);
      }
    };

    followPointer(move, end, { element: line, pointerId: event.pointerId });
  };

  const createLine = (row: OutlineRow): HTMLElement => {
    const line = element('div', undefined, `outline-row ${row.kind}${isSelected(row) ? ' selected' : ''}`);
    const twisty = element('span', row.hasChildren ? (folded.has(row.key) ? '▸' : '▾') : '', 'outline-twisty');
    const relation = row.relation && RELATION_LABELS[row.relation]();

    line.dataset.key = row.key;
    line.style.paddingLeft = `${4 + row.depth * 14}px`;
    line.setAttribute('role', 'treeitem');
    line.setAttribute('aria-level', String(row.depth + 1));
    line.setAttribute('aria-selected', String(isSelected(row)));
    if (row.hasChildren) {
      line.setAttribute('aria-expanded', String(!folded.has(row.key)));
    }
    line.append(twisty, element('span', getIcon(row), 'outline-icon'));
    if (relation) {
      line.append(element('span', relation, 'outline-relation'));
    }
    line.append(element('span', row.label, 'outline-label'));
    if (row.detail) {
      line.append(element('span', row.detail, 'outline-detail'));
    }
    if (row.kind === 'definition' && row.isReadOnly) {
      const lock = element('span', '🔒', 'outline-lock');

      lock.title = l10n.t("In the game's files: the first edit writes the mod's own version");
      line.append(lock);
    }
    if (row.kind === 'link') {
      line.title = l10n.t('{0} is shown in full above; select to edit it there', row.label);
    }
    line.append(createActions(row));
    twisty.addEventListener('pointerdown', (event) => {
      event.stopPropagation();
      if (row.hasChildren) {
        toggle(row);
      }
    });
    line.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) {
        return;
      }
      list.focus({ preventScroll: true });
      selectRow(row);
      if (row.kind === 'nugget') {
        startDrag(row, line, event);
      }
    });
    line.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      if (row.kind === 'nugget') {
        selectRow(row);
        showRowMenu(row, event.clientX, event.clientY);
      }
    });
    line.addEventListener('dblclick', () => {
      if (row.hasChildren) {
        toggle(row);
      }
    });
    return line;
  };

  const render = () => {
    shown = listShownRows(rows, folded);
    if (!shown.length) {
      list.replaceChildren(empty);
      return;
    }
    list.replaceChildren(...shown.map(createLine));
    list.querySelector('.outline-row.selected')?.scrollIntoView({ block: 'nearest' });
  };

  window.addEventListener('pointerdown', (event) => {
    if (!rowMenu?.contains(event.target as Node)) {
      closeRowMenu();
    }
  });
  list.addEventListener('scroll', closeRowMenu);
  onPlayedChange(() => render());

  list.addEventListener('keydown', (event) => {
    const at = shown.findIndex(isSelected);
    const row = shown[at];

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (event.altKey && row?.kind === 'nugget') {
        const siblings = rows.filter((each) => each.kind === 'nugget' && each.definition === row.definition);
        const index = row.nuggetIndex! + (event.key === 'ArrowDown' ? 1 : -1);

        if (index >= 0 && index < siblings.length) {
          moveNugget(row, index);
        }
        return;
      }
      selectRow(shown[Math.max(0, Math.min(shown.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)))]);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      if (row?.hasChildren && folded.has(row.key) === (event.key === 'ArrowRight')) {
        toggle(row);
      } else if (event.key === 'ArrowLeft' && row) {
        selectRow([...shown.slice(0, at)].reverse().find((each) => each.depth < row.depth));
      }
    } else if (event.key === 'Delete' && row && (row.kind === 'nugget' || row.kind === 'module')) {
      event.preventDefault();
      removeRow(row);
    } else if (event.key === 'Enter' && row?.kind === 'link') {
      selectRow(row);
    }
  });

  return {
    refresh() {
      rows = state.effect ? buildOutline(state.effect) : [];
      for (const row of rows) {
        if (!seen.has(row.key)) {
          seen.add(row.key);
          if (row.kind === 'definition' && row.depth > 0 && findDefinition(row.definition)?.kind === 'particleSystem') {
            folded.add(row.key);
          }
        }
      }
      if (followed) {
        const moved = rows.find((row) => row.kind === 'nugget' && row.definition === followed!.definition && row.nuggetIndex === followed!.index);

        followed = undefined;
        if (moved) {
          selectRow(moved);
        }
      }
      render();
    },
    render,
    showSelection() {
      let selected: HTMLElement | undefined;

      for (const line of list.querySelectorAll<HTMLElement>('.outline-row')) {
        const row = shown.find((each) => each.key === line.dataset.key);
        const isOn = !!row && isSelected(row);

        line.classList.toggle('selected', isOn);
        line.setAttribute('aria-selected', String(isOn));
        selected = isOn ? line : selected;
      }
      selected?.scrollIntoView({ block: 'nearest' });
    },
  };
};
