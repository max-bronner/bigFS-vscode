import { l10n } from '../../core/l10n';
import { element } from '../shared/element';
import { createButton } from '../shared/createButton';
import type { SearchHit } from './graphSearch';

export interface SearchBarHandlers {
  find(query: string): SearchHit[];
  show(hit: SearchHit): void;
  onClose(): void;
}

export interface SearchBar {
  element: HTMLElement;
  readonly isOpen: boolean;
  open(): void;
  close(): void;
  step(direction: 1 | -1): void;
}

export const createSearchBar = ({ find, show, onClose }: SearchBarHandlers): SearchBar => {
  const bar = element('div', undefined, 'search-bar');
  const field = element('input');
  const count = element('span', '', 'search-count');
  let hits: SearchHit[] = [];
  let shown = -1;
  let isOpen = false;

  const describeCount = () => {
    if (!field.value.trim()) {
      return '';
    }
    if (!hits.length) {
      return l10n.t('No results');
    }
    return shown < 0 ? l10n.t('{0} found', hits.length) : l10n.t('{0} of {1}', shown + 1, hits.length);
  };

  const update = () => {
    hits = find(field.value);
    shown = -1;
    count.textContent = describeCount();
  };

  const step = (direction: 1 | -1) => {
    if (!hits.length) {
      return;
    }
    shown = shown < 0 ? (direction > 0 ? 0 : hits.length - 1) : (shown + direction + hits.length) % hits.length;
    count.textContent = describeCount();
    show(hits[shown]);
  };

  const close = () => {
    if (!isOpen) {
      return;
    }
    isOpen = false;
    bar.hidden = true;
    onClose();
  };

  const previous = createButton('↑', l10n.t('Previous result (Shift+Enter)'), () => step(-1));
  const next = createButton('↓', l10n.t('Next result (Enter)'), () => step(1));
  const closeButton = createButton('✕', l10n.t('Close (Escape)'), close);

  bar.hidden = true;
  bar.setAttribute('role', 'search');
  field.type = 'text';
  field.placeholder = l10n.t('Search nodes, fields and values');
  field.spellcheck = false;
  field.setAttribute('aria-label', l10n.t('Search nodes, fields and values'));
  field.dataset.focus = 'search-field';
  count.setAttribute('aria-live', 'polite');
  field.oninput = update;
  field.onkeydown = (event) => {
    if (event.key === 'Enter' || event.key === 'F3') {
      event.preventDefault();
      step(event.shiftKey ? -1 : 1);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  };
  bar.append(field, count, previous, next, closeButton);

  return {
    element: bar,
    get isOpen() {
      return isOpen;
    },
    open: () => {
      if (!isOpen) {
        isOpen = true;
        bar.hidden = false;
        update();
      }
      field.focus();
      field.select();
    },
    close,
    step,
  };
};
