import { l10n } from '../../core/l10n';
import { element } from '../shared/element';
import { openPopover, placePopover } from './popover';

const SHOWN_LIMIT = 200;

export interface NamePicker {
  setNames(names: readonly string[], marks?: Readonly<Record<string, string>>): void;
  close(): void;
  showPreview(name: string, lines: readonly string[], path: string): void;
}

export interface NamePickerOptions {
  current?: string;
  preview?(name: string): void;
}

const PREVIEW_DELAY = 150;

export const openNamePicker = (
  host: HTMLElement,
  at: { x: number; y: number },
  title: string,
  choose: (name: string) => void,
  onClose: (isAnswered: boolean) => void,
  { current, preview }: NamePickerOptions = {},
): NamePicker => {
  const box = element('div', undefined, 'picker');
  const heading = element('div', title, 'picker-title');
  const search = element('input');
  const list = element('ul');
  const listId = `picker-list-${Date.now()}`;
  let names: readonly string[] | undefined;
  let marks: Readonly<Record<string, string>> = {};
  let shown: string[] = [];
  let active = 0;
  let isOpen = true;
  const pane = element('pre', undefined, 'picker-preview muted');
  let previewed: string | undefined;
  let previewTimer: ReturnType<typeof setTimeout> | undefined;

  const schedulePreview = () => {
    const name = shown[active];

    if (!preview || name === previewed) {
      return;
    }
    previewed = name;
    clearTimeout(previewTimer);
    pane.textContent = name ? l10n.t('Loading {0}…', name) : '';
    if (name) {
      previewTimer = setTimeout(() => preview(name), PREVIEW_DELAY);
    }
  };

  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', title);
  search.type = 'text';
  search.placeholder = l10n.t('Search names…');
  search.spellcheck = false;
  search.setAttribute('role', 'combobox');
  search.setAttribute('aria-controls', listId);
  search.setAttribute('aria-expanded', 'true');
  list.id = listId;
  list.setAttribute('role', 'listbox');

  let close: (isAnswered: boolean) => void = () => undefined;
  const pickName = (name: string) => {
    close(true);
    choose(name);
  };
  const render = () => {
    if (!names) {
      list.replaceChildren(element('li', l10n.t('Loading names…'), 'muted'));
      return;
    }

    const query = search.value.trim().toLowerCase();
    const starts = names.filter((name) => name.toLowerCase().startsWith(query));
    const contains = query
      ? names.filter((name) => !name.toLowerCase().startsWith(query) && name.toLowerCase().includes(query))
      : [];

    shown = [...starts, ...contains].slice(0, SHOWN_LIMIT);
    active = Math.min(active, Math.max(0, shown.length - 1));
    list.replaceChildren(
      ...shown.map((name, at) => {
        const item = element('li', name);
        const tags = [name === current && 'current', marks[name]].filter((tag): tag is string => Boolean(tag));

        for (const tag of tags) {
          item.append(element('span', tag, `tag ${tag === 'current' ? 'current' : ''}`));
        }
        item.classList.toggle('current', name === current);

        item.id = `${listId}-${at}`;
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', String(at === active));
        item.onpointerdown = (event) => {
          event.preventDefault();
          pickName(name);
        };
        item.onpointerenter = () => {
          if (preview && active !== at) {
            active = at;
            render();
          }
        };
        return item;
      }),
    );
    if (!shown.length) {
      list.append(element('li', names.length ? l10n.t('No name matches') : l10n.t('The index knows no names here yet'), 'muted'));
    }
    search.setAttribute('aria-activedescendant', shown.length ? `${listId}-${active}` : '');
    list.children[active]?.scrollIntoView({ block: 'nearest' });
    schedulePreview();
  };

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
      pickName(shown[active]);
    }
  };
  if (preview) {
    const body = element('div', undefined, 'picker-body');

    box.classList.add('previewing');
    pane.setAttribute('aria-live', 'polite');
    body.append(list, pane);
    box.append(heading, search, body);
  } else {
    box.append(heading, search, list);
  }
  box.append(element('div', l10n.t('Enter picks · Esc closes · or drag a wire onto a node instead'), 'picker-hint muted'));
  render();

  const popover = openPopover(box, {
    host,
    place: (size) => placePopover(size, at, { left: 0, top: 0, width: host.clientWidth, height: host.clientHeight }),
    focus: search,
    onDismiss: (isEscape) => close(isEscape),
  });

  close = (isAnswered) => {
    if (isOpen) {
      isOpen = false;
      clearTimeout(previewTimer);
      popover.close();
      onClose(isAnswered);
    }
  };
  return {
    setNames(next, nextMarks = {}) {
      names = next;
      marks = nextMarks;
      render();
      popover.layout();
    },
    close: () => close(false),
    showPreview(name, lines, path) {
      if (name === previewed) {
        pane.textContent = [path, '', ...lines].join('\n');
        popover.layout();
      }
    },
  };
};
