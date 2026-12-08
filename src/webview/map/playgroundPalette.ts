import { filterChoices } from '../shared/createSearchPicker';
import { element } from '../shared/element';
import { TARGET_DUMMY } from './playgroundStore';
import { l10n } from '../../core/l10n';

export interface PaletteEntry {
  template: string;
  isDummy?: boolean;
}

export interface PaletteOptions {
  onArm(entry: PaletteEntry): void;
  onDrag(entry: PaletteEntry, event: PointerEvent): void;
}

const MAX_ENTRIES = 40;
const DRAG_SLOP = 5;

export const createPalette = ({ onArm, onDrag }: PaletteOptions) => {
  const root = element('div', undefined, 'playground-palette');
  const search = element('input');
  const list = element('div', undefined, 'playground-palette-list');
  let names: readonly string[] = [];
  let armed: PaletteEntry | undefined;

  search.type = 'search';
  search.placeholder = l10n.t('Search objects to place');
  search.setAttribute('aria-label', l10n.t('Search objects to place'));
  search.setAttribute('aria-controls', 'playgroundPaletteList');
  list.id = 'playgroundPaletteList';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', l10n.t('Objects to place: drag one onto the 3D view, or pick one and click the view'));
  root.append(search, list);

  const isArmed = (entry: PaletteEntry) => !!armed && armed.template === entry.template && !!armed.isDummy === !!entry.isDummy;

  const createItem = (entry: PaletteEntry) => {
    const item = element('div', entry.template, entry.isDummy ? 'palette-entry dummy' : 'palette-entry');
    item.tabIndex = -1;
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', String(isArmed(entry)));
    item.title = entry.isDummy
      ? l10n.t('A post with a ring to fire at, drawn by bigFS: no game object')
      : l10n.t('Drag onto the 3D view, or click and then click the view');
    item.dataset.template = entry.template;
    item.addEventListener('pointerdown', (down) => {
      if (down.button !== 0) {
        return;
      }

      const onMove = (event: PointerEvent) => {
        if (event.pointerId === down.pointerId && Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > DRAG_SLOP) {
          stop();
          onDrag(entry, event);
        }
      };
      const onUp = (event: PointerEvent) => {
        if (event.pointerId === down.pointerId) {
          stop();
          onArm(entry);
        }
      };
      const stop = () => {
        window.removeEventListener('pointermove', onMove, true);
        window.removeEventListener('pointerup', onUp, true);
      };

      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onUp, true);
      down.preventDefault();
    });
    item.addEventListener('keydown', (event) => {
      const items = [...list.querySelectorAll<HTMLElement>('.palette-entry')];
      const at = items.indexOf(item);

      if (event.key === 'Enter' || event.key === ' ') {
        onArm(entry);
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        items[(at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
      } else if (event.key === 'Home') {
        search.focus();
      } else {
        return;
      }
      event.preventDefault();
    });
    return item;
  };

  const render = () => {
    const entries: PaletteEntry[] = [
      { template: TARGET_DUMMY, isDummy: true },
      ...filterChoices(names, search.value, MAX_ENTRIES).map((template) => ({ template })),
    ];
    const items = entries.map(createItem);

    list.replaceChildren(...items);
    (items.find((item, at) => isArmed(entries[at])) ?? items[0]).tabIndex = 0;
  };

  search.addEventListener('input', render);
  search.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'Enter') {
      list.querySelector<HTMLElement>('.palette-entry:not(.dummy)')?.focus();
      event.preventDefault();
    }
  });
  render();

  return {
    element: root,
    setChoices(choices: readonly string[]) {
      names = choices;
      render();
    },
    setArmed(entry: PaletteEntry | undefined) {
      armed = entry;
      for (const item of list.querySelectorAll<HTMLElement>('.palette-entry')) {
        const isItemArmed = !!entry && item.dataset.template === entry.template && item.classList.contains('dummy') === !!entry.isDummy;

        item.classList.toggle('armed', isItemArmed);
        item.setAttribute('aria-selected', String(isItemArmed));
      }
    },
    setQuery(query: string) {
      search.value = query;
      render();
    },
  };
};

export type Palette = ReturnType<typeof createPalette>;
