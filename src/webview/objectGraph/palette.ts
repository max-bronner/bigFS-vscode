import { l10n } from '../../core/l10n';
import { element } from '../shared/element';

export interface PaletteEntry {
  label: string;
  detail: string;
  group: string;
  badge?: string;
  run(): void;
}

const ENTRIES_SHOWN = 800;

export const rankPaletteEntry = (entry: Pick<PaletteEntry, 'label' | 'detail'>, query: string): number | undefined => {
  const search = query.trim().toLowerCase();
  const label = entry.label.toLowerCase();

  if (!search) {
    return 0;
  }

  const wholeWord = new RegExp(`(^|\\W)${search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|\\W)`);
  const word = wholeWord.exec(label);

  if (word) {
    return word.index === 0 ? 0 : 1;
  }
  if (label.startsWith(search)) {
    return 2;
  }
  if (label.includes(search)) {
    return 3;
  }
  return entry.detail.toLowerCase().includes(search) ? 4 : undefined;
};

export const orderPaletteEntries = <Entry extends Pick<PaletteEntry, 'label' | 'detail' | 'group'>>(
  entries: readonly Entry[],
  query: string,
): Entry[] => {
  const matched = entries.flatMap((entry, order) => {
    const rank = rankPaletteEntry(entry, query);

    return rank === undefined ? [] : [{ entry, order, rank }];
  });
  const groupRanks = new Map<string, number>();

  for (const { entry, rank } of matched) {
    groupRanks.set(entry.group, Math.min(groupRanks.get(entry.group) ?? rank, rank));
  }

  const groupOrder = [...groupRanks.keys()];
  const groupKey = (group: string) => groupRanks.get(group)! * groupOrder.length + groupOrder.indexOf(group);

  return matched
    .sort((a, b) => groupKey(a.entry.group) - groupKey(b.entry.group) || a.rank - b.rank || a.order - b.order)
    .map((each) => each.entry);
};

export const createPalette = (entries: readonly PaletteEntry[], title: string, close: () => void): HTMLElement => {
  const box = element('div', undefined, 'picker menu palette');
  const search = element('input');
  const list = element('ul');
  let shown: PaletteEntry[] = [];
  let active = 0;

  const render = () => {
    shown = orderPaletteEntries(entries, search.value).slice(0, ENTRIES_SHOWN);
    active = Math.min(active, Math.max(0, shown.length - 1));
    list.replaceChildren(
      ...shown.flatMap((entry, at) => {
        const item = element('li', undefined, at === active ? 'active' : undefined);
        const heading = at === 0 || shown[at - 1].group !== entry.group ? [element('li', entry.group, 'palette-heading')] : [];

        heading.forEach((each) => each.setAttribute('role', 'presentation'));
        item.id = `palette-entry-${at}`;
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', String(at === active));
        const label = element('span', entry.label, 'palette-label');

        if (entry.badge) {
          label.append(element('span', entry.badge, 'tag palette-badge'));
        }
        item.append(label, element('span', entry.detail, 'palette-detail'));
        item.title = `${entry.label}\n${entry.detail}`;
        item.onpointerdown = (event) => event.preventDefault();
        item.onclick = () => run(entry);
        return [...heading, item];
      }),
    );
    search.setAttribute('aria-expanded', String(shown.length > 0));
    if (shown.length) {
      search.setAttribute('aria-activedescendant', `palette-entry-${active}`);
    } else {
      search.removeAttribute('aria-activedescendant');
    }
    list.querySelector(`#palette-entry-${active}`)?.scrollIntoView({ block: 'nearest' });
  };
  const run = (entry: PaletteEntry) => {
    close();
    entry.run();
  };

  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', title);
  search.type = 'text';
  search.placeholder = l10n.t('Search recipes, definitions, blocks and fields');
  search.spellcheck = false;
  search.setAttribute('role', 'combobox');
  search.setAttribute('aria-label', l10n.t('Search recipes, definitions, blocks and fields'));
  search.setAttribute('aria-autocomplete', 'list');
  search.setAttribute('aria-controls', 'palette-list');
  list.id = 'palette-list';
  list.setAttribute('role', 'listbox');
  search.oninput = () => {
    active = 0;
    render();
  };
  search.onkeydown = (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      active = Math.max(0, Math.min(shown.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1)));
      render();
    } else if (event.key === 'Enter' && shown[active]) {
      event.preventDefault();
      run(shown[active]);
    }
  };
  box.append(element('div', title, 'picker-title'), search, list);
  render();
  return box;
};
