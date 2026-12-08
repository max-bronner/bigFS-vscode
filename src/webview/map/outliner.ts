import { element } from '../shared/element';
import { createCheckMenu } from './checkMenu';
import { combineSelection, type MapSelection, type MapThingId } from './mapSelection';
import {
  OUTLINER_GROUPS,
  buildOutlinerRows,
  findRow,
  getOutlinerKeyResult,
  listOutlinerItems,
  listRange,
  type OutlinerCursor,
  type OutlinerGroup,
  type OutlinerItems,
  type OutlinerRow,
} from './outlinerModel';
import type { MapView } from './protocol';
import { l10n } from '../../core/l10n';

export interface OutlinerHost {
  getSelection(): MapSelection;
  setSelection(selection: Set<MapThingId>): void;
  goTo(id: MapThingId): void;
  rename(): void;
  deleteSelected(): void;
  duplicateSelected(): void;
}

const ROW_HEIGHT = 22;

const OVERSCAN = 8;

export const createOutliner = (tree: HTMLElement, filter: HTMLInputElement, host: OutlinerHost) => {
  const spacer = element('div', undefined, 'outliner-rows');
  const view = {
    filter: '',
    kinds: new Set<OutlinerGroup>(OUTLINER_GROUPS.map((entry) => entry.group)),
    expanded: new Set<OutlinerGroup>(['waypoints']),
  };
  let items: OutlinerItems = { objects: [], waypoints: [], areas: [], water: [], roads: [] };
  let rows: OutlinerRow[] = [];
  let cursor: OutlinerCursor = { focus: 0, anchor: 0 };
  let isDrawQueued = false;
  let isSelecting = false;

  const select = (selection: Set<MapThingId>) => {
    isSelecting = true;
    try {
      host.setSelection(selection);
    } finally {
      isSelecting = false;
    }
  };

  tree.setAttribute('role', 'tree');
  tree.setAttribute('aria-multiselectable', 'true');
  tree.setAttribute('aria-label', l10n.t('Map'));
  tree.tabIndex = 0;
  tree.replaceChildren(spacer);

  const rowId = (index: number) => `outliner-row-${index}`;

  const drawRow = (row: OutlinerRow, index: number, selection: MapSelection): HTMLElement => {
    const line = element('div', undefined, 'outliner-row');

    line.id = rowId(index);
    line.setAttribute('role', 'treeitem');
    line.style.top = `${index * ROW_HEIGHT}px`;
    line.dataset.row = String(index);
    line.setAttribute('aria-setsize', String(rows.length));
    line.setAttribute('aria-posinset', String(index + 1));
    line.classList.toggle('focused', index === cursor.focus);
    if (row.kind === 'group') {
      line.classList.add('group');
      line.setAttribute('aria-level', '1');
      line.setAttribute('aria-expanded', String(row.isExpanded));
      line.append(element('span', row.isExpanded ? '▾' : '▸', 'twisty'), element('span', row.label, 'label'));
      return line;
    }

    const { item } = row;
    const isSelected = selection.has(item.id);

    line.setAttribute('aria-level', '2');
    line.setAttribute('aria-selected', String(isSelected));
    line.classList.toggle('selected', isSelected);
    line.classList.toggle('readonly-row', item.isReadOnly);
    line.dataset.id = item.id;
    line.append(element('span', `${item.isStart ? '⦿ ' : ''}${item.label}`, 'label'), element('span', item.detail, 'muted'));
    if (item.isStart) {
      line.title = l10n.t('Start position');
    } else if (item.isReadOnly) {
      line.title = l10n.t('Shown only; editing comes later');
    }
    return line;
  };

  const draw = () => {
    isDrawQueued = false;

    const first = Math.max(0, Math.floor(tree.scrollTop / ROW_HEIGHT) - OVERSCAN);
    const last = Math.min(rows.length, Math.ceil((tree.scrollTop + tree.clientHeight) / ROW_HEIGHT) + OVERSCAN);
    const selection = host.getSelection();
    const drawn: HTMLElement[] = [];

    for (let index = first; index < last; index++) {
      drawn.push(drawRow(rows[index], index, selection));
    }
    if (rows[cursor.focus] && (cursor.focus < first || cursor.focus >= last)) {
      drawn.push(drawRow(rows[cursor.focus], cursor.focus, selection));
    }
    spacer.style.height = `${rows.length * ROW_HEIGHT}px`;
    spacer.replaceChildren(...drawn);
    if (rows[cursor.focus]) {
      tree.setAttribute('aria-activedescendant', rowId(cursor.focus));
    } else {
      tree.removeAttribute('aria-activedescendant');
    }
  };

  const queueDraw = () => {
    if (!isDrawQueued) {
      isDrawQueued = true;
      requestAnimationFrame(draw);
    }
  };

  const scrollToRow = (index: number) => {
    const top = index * ROW_HEIGHT;

    if (top < tree.scrollTop) {
      tree.scrollTop = top;
    } else if (top + ROW_HEIGHT > tree.scrollTop + tree.clientHeight) {
      tree.scrollTop = top + ROW_HEIGHT - tree.clientHeight;
    }
  };

  const rebuild = () => {
    const focusedId = rows[cursor.focus]?.kind === 'item' ? (rows[cursor.focus] as { item: { id: MapThingId } }).item.id : undefined;

    rows = buildOutlinerRows(items, view);
    if (focusedId !== undefined && findRow(rows, focusedId) >= 0) {
      cursor = { focus: findRow(rows, focusedId), anchor: Math.min(cursor.anchor, rows.length - 1) };
    } else {
      cursor = { focus: Math.min(cursor.focus, Math.max(rows.length - 1, 0)), anchor: Math.min(cursor.anchor, Math.max(rows.length - 1, 0)) };
    }
    draw();
  };

  const toggleGroup = (group: OutlinerGroup) => {
    if (view.expanded.has(group)) {
      view.expanded.delete(group);
    } else {
      view.expanded.add(group);
    }
    rebuild();
  };

  tree.addEventListener('scroll', queueDraw);
  new ResizeObserver(queueDraw).observe(tree);
  tree.addEventListener('click', (event) => {
    const line = (event.target as Element).closest<HTMLElement>('.outliner-row');

    if (!line) {
      return;
    }

    const index = Number(line.dataset.row);
    const row = rows[index];

    if (!row) {
      return;
    }
    if (row.kind === 'group') {
      cursor = { focus: index, anchor: index };
      toggleGroup(row.group);
      return;
    }
    if (event.shiftKey) {
      cursor = { focus: index, anchor: cursor.anchor };
      select(new Set(listRange(rows, cursor.anchor, index)));
    } else {
      cursor = { focus: index, anchor: index };
      select(combineSelection(host.getSelection(), [row.item.id], event.ctrlKey || event.metaKey ? 'toggle' : 'replace'));
    }
    draw();
  });
  tree.addEventListener('dblclick', (event) => {
    const id = (event.target as Element).closest<HTMLElement>('.outliner-row')?.dataset.id;

    if (id) {
      host.goTo(id as MapThingId);
    }
  });
  tree.addEventListener('keydown', (event) => {
    const result = getOutlinerKeyResult(rows, host.getSelection(), cursor, event);

    if (!result) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    cursor = result.cursor;
    scrollToRow(cursor.focus);
    if (result.toggleGroup) {
      toggleGroup(result.toggleGroup);
    }
    if (result.selection) {
      select(result.selection);
    }

    const row = rows[cursor.focus];

    if (result.action === 'goTo' && row?.kind === 'item') {
      host.goTo(row.item.id);
    } else if (result.action === 'rename') {
      host.rename();
    } else if (result.action === 'delete') {
      host.deleteSelected();
    } else if (result.action === 'duplicate') {
      host.duplicateSelected();
    }
    draw();
  });
  filter.addEventListener('input', () => {
    view.filter = filter.value;
    tree.scrollTop = 0;
    rebuild();
  });

  const kindsMenu = createCheckMenu(l10n.t('Kinds'), l10n.t('Which kinds of thing the list shows'), () =>
    OUTLINER_GROUPS.map(({ group, label }) => ({
      label,
      isChecked: view.kinds.has(group),
      onSelect: () => {
        if (view.kinds.has(group)) {
          view.kinds.delete(group);
        } else {
          view.kinds.add(group);
        }
        rebuild();
      },
    })),
  );

  return {
    kindsMenu: kindsMenu.element,
    update(map: MapView) {
      items = listOutlinerItems(map);
      rebuild();
    },
    showSelection() {
      const last = [...host.getSelection()].pop();

      if (!isSelecting && last) {
        const group = OUTLINER_GROUPS.find(({ group: each }) => items[each].some((item) => item.id === last))?.group;

        if (group && !view.expanded.has(group) && view.kinds.has(group)) {
          view.expanded.add(group);
          rows = buildOutlinerRows(items, view);
        }

        const index = findRow(rows, last);

        if (index >= 0) {
          cursor = { focus: index, anchor: index };
          scrollToRow(index);
        }
      }
      draw();
    },
    hasFocus: () => tree.contains(document.activeElement),
  };
};

export type Outliner = ReturnType<typeof createOutliner>;
