import { element } from '../shared/element';
import { startItemDrag } from './itemDrag';
import { placePopup } from '../shared/pickerPopup';
import type { HoverPreview } from '../shared/pickerPopup';
import { l10n } from '../../core/l10n';

export interface TemplatePickerHost {
  getTemplates(): readonly string[];
  getSorting(template: string): string | undefined;
  hasSortings(): boolean;
  requestSortings(): void;
  getThumbnail(template: string): string | null | undefined;
  requestThumbnail(template: string): void;
  createThumbnail?(template: string): HTMLElement;
  onPick(template: string): void;
  preview: HoverPreview;
}

export interface TemplatePicker {
  readonly element: HTMLElement;
  showThumbnail(template: string): void;
  refresh(): void;
  close(): void;
}

export interface TemplateGroup {
  label: string;
  templates: string[];
}

export const MAX_SEARCH_RESULTS = 300;
const MAX_GROUP_ROWS = 600;
const POPUP_HEIGHT = 460;

const GROUP_ORDER = ['SHRUBBERY', 'MISC_NATURAL', 'PROPS', 'MISC_MAN_MADE', 'STRUCTURE', 'UNIT'];

export const formatSorting = (sorting: string | undefined): string =>
  sorting ? sorting.charAt(0).toUpperCase() + sorting.slice(1).toLowerCase().replace(/_/g, ' ') : l10n.t('Other');

export const groupTemplates = (
  templates: readonly string[],
  getSorting: (template: string) => string | undefined,
  query: string,
  limit = Infinity,
): { groups: TemplateGroup[]; matched: number } => {
  const needle = query.trim().toLowerCase();
  const bySorting = new Map<string, string[]>();
  let matched = 0;

  for (const template of templates) {
    if (needle && !template.toLowerCase().includes(needle)) {
      continue;
    }
    matched++;
    if (matched > limit) {
      continue;
    }

    const sorting = getSorting(template)?.toUpperCase() ?? '';

    bySorting.set(sorting, [...(bySorting.get(sorting) ?? []), template]);
  }

  const rank = (sorting: string) => (sorting === '' ? GROUP_ORDER.length + 2 : GROUP_ORDER.includes(sorting) ? GROUP_ORDER.indexOf(sorting) : GROUP_ORDER.length + 1);
  const groups = [...bySorting]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([sorting, names]) => ({ label: formatSorting(sorting || undefined), templates: names }));

  return { groups, matched };
};

export const createTemplatePicker = (host: TemplatePickerHost, label: string): TemplatePicker => {
  const root = element('span', undefined, 'template-picker');
  const button = element('button', `${label} ▾`, 'check-menu-button');
  const popup = element('div', undefined, 'picker-popup template-popup');
  const search = element('input', undefined, 'picker-search');
  const list = element('div', undefined, 'picker-list');
  const status = element('div', undefined, 'muted picker-status');
  const opened = new Set<string>();

  button.type = 'button';
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-expanded', 'false');
  popup.hidden = true;
  popup.setAttribute('role', 'dialog');
  popup.setAttribute('aria-label', l10n.t('Object templates'));
  search.type = 'search';
  search.placeholder = l10n.t('Search objects');
  search.setAttribute('aria-label', l10n.t('Search object templates'));
  list.setAttribute('role', 'listbox');
  popup.append(search, status, list);
  root.append(button, popup);

  const showPreview = (item: HTMLElement, template: string) => {
    const thumbnail = host.getThumbnail(template);

    host.preview.show(item, renderThumbnail(thumbnail), template);
    if (thumbnail === undefined) {
      host.requestThumbnail(template);
    }
  };

  const createItem = (template: string) => {
    const item = element('button', undefined, 'picker-item');

    item.type = 'button';
    item.append(...(host.createThumbnail ? [host.createThumbnail(template)] : []), element('span', template, 'label'));
    item.setAttribute('role', 'option');
    item.dataset.template = template;
    item.title = l10n.t('{0} · click to add · drag into a palette', template);
    item.onclick = () => {
      host.onPick(template);
      close();
      button.focus();
    };
    item.onpointerenter = () => showPreview(item, template);
    item.onfocus = () => showPreview(item, template);
    item.onpointerleave = () => host.preview.hide();
    item.onpointerdown = (event) => startItemDrag(event, { item: { kind: 'template', name: template } }, template, () => close());
    return item;
  };

  const show = () => {
    const query = search.value.trim();
    const { groups, matched } = groupTemplates(host.getTemplates(), (template) => host.getSorting(template), query, query ? MAX_SEARCH_RESULTS : Infinity);

    status.textContent = !host.getTemplates().length
      ? l10n.t('Reading the INI templates…')
      : query && matched > MAX_SEARCH_RESULTS
        ? l10n.t('{0} more: type more of the name', matched - MAX_SEARCH_RESULTS)
        : query && !matched
          ? l10n.t('No template matches')
          : host.hasSortings()
            ? ''
            : l10n.t('Reading the templates’ editor sortings…');
    status.hidden = !status.textContent;
    list.replaceChildren(
      ...groups.map((group) => {
        const section = element('details', undefined, 'picker-group');
        const summary = element('summary', `${group.label} (${group.templates.length})`);
        const fill = () => {
          if (section.open && section.childElementCount === 1) {
            section.append(...group.templates.slice(0, MAX_GROUP_ROWS).map(createItem));
            if (group.templates.length > MAX_GROUP_ROWS) {
              section.append(element('div', l10n.t('{0} more: search to find them', group.templates.length - MAX_GROUP_ROWS), 'muted picker-status'));
            }
          }
        };

        section.append(summary);
        section.open = !!query || groups.length === 1 || opened.has(group.label);
        section.ontoggle = () => {
          if (!query) {
            if (section.open) {
              opened.add(group.label);
            } else {
              opened.delete(group.label);
            }
          }
          fill();
        };
        fill();
        return section;
      }),
    );
  };

  const onOutside = (event: PointerEvent) => {
    if (!root.contains(event.target as Node)) {
      close();
    }
  };

  const open = () => {
    host.requestSortings();
    popup.hidden = false;
    show();
    placePopup(button, popup, POPUP_HEIGHT);
    button.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', onOutside, true);
    search.focus();
  };

  function close() {
    if (popup.hidden) {
      return;
    }
    popup.hidden = true;
    host.preview.hide();
    button.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onOutside, true);
  }

  button.onclick = () => (popup.hidden ? open() : close());
  search.oninput = show;
  popup.addEventListener('keydown', (event) => {
    event.stopPropagation();

    const items = [...list.querySelectorAll<HTMLButtonElement>('.picker-item')];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);

    if (event.key === 'Escape') {
      close();
      button.focus();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      items[Math.min(Math.max(at + (event.key === 'ArrowDown' ? 1 : -1), 0), items.length - 1)]?.focus();
    } else if (event.key === 'Enter' && event.target === search) {
      items[0]?.click();
    }
  });
  list.addEventListener('wheel', (event) => event.stopPropagation(), { passive: true });

  return {
    element: root,
    showThumbnail(template) {
      const item = host.preview.item;

      if (item?.dataset.template?.toLowerCase() === template.toLowerCase()) {
        host.preview.update(item, renderThumbnail(host.getThumbnail(template)));
      }
    },
    refresh() {
      if (!popup.hidden) {
        show();
      }
    },
    close,
  };
};

export const renderThumbnail = (thumbnail: string | null | undefined): Node => {
  if (thumbnail) {
    const image = element('img');

    image.src = thumbnail;
    image.alt = '';
    return image;
  }
  return element('span', thumbnail === null ? l10n.t('No model') : l10n.t('Loading model…'), 'muted');
};
