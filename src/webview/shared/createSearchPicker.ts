import { element } from './element';
import { l10n } from '../../core/l10n';

const MAX_SHOWN = 200;

const MAX_LIST_HEIGHT = 240;

export const filterChoices = (names: readonly string[], query: string, limit = MAX_SHOWN): string[] => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);

  if (!words.length) {
    return names.slice(0, limit);
  }

  const lowered = query.trim().toLowerCase();
  const starting: string[] = [];
  const holding: string[] = [];

  for (const name of names) {
    const lower = name.toLowerCase();

    if (!words.every((word) => lower.includes(word))) {
      continue;
    }
    (lower.startsWith(lowered) ? starting : holding).push(name);
    if (starting.length >= limit) {
      break;
    }
  }
  return [...starting, ...holding].slice(0, limit);
};

export interface SearchPicker {
  readonly element: HTMLElement;
  setChoices(names: readonly string[]): void;
  getValue(): string;
  setValue(value: string): void;
}

export interface SearchPickerOptions {
  placeholder: string;
  label: string;
  onPick?(name: string): void;
  isFreeText?: boolean;
}

let pickerCount = 0;

export const createSearchPicker = ({ placeholder, label, onPick, isFreeText }: SearchPickerOptions): SearchPicker => {
  const root = element('div', undefined, 'search-picker');
  const input = element('input');
  const list = element('div', undefined, 'search-picker-list');
  const id = `search-picker-${++pickerCount}`;
  let choices: readonly string[] = [];
  let shown: string[] = [];
  let active = -1;

  input.type = isFreeText ? 'text' : 'search';
  input.placeholder = placeholder;
  input.setAttribute('aria-label', label);
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', id);
  input.setAttribute('aria-expanded', 'false');
  list.id = id;
  list.setAttribute('role', 'listbox');
  list.hidden = true;
  root.append(input, list);

  const place = () => {
    const box = input.getBoundingClientRect();
    const below = window.innerHeight - box.bottom;
    const isAbove = below < Math.min(MAX_LIST_HEIGHT, list.scrollHeight) && box.top > below;

    list.style.position = 'fixed';
    list.style.left = `${box.left}px`;
    list.style.width = `${box.width}px`;
    list.style.right = 'auto';
    list.style.top = isAbove ? 'auto' : `${box.bottom}px`;
    list.style.bottom = isAbove ? `${window.innerHeight - box.top}px` : 'auto';
    list.style.maxHeight = `${Math.min(MAX_LIST_HEIGHT, isAbove ? box.top : below)}px`;
  };
  const follow = (event: Event) => event.target !== list && place();
  const close = () => {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    window.removeEventListener('scroll', follow, true);
  };
  const mark = (at: number) => {
    active = at;
    [...list.children].forEach((child, index) => child.classList.toggle('active', index === at));
    list.children[at]?.scrollIntoView({ block: 'nearest' });
  };
  const pick = (name: string) => {
    input.value = name;
    close();
    onPick?.(name);
  };
  const open = (isWhole = false) => {
    shown = filterChoices(choices, isWhole ? '' : input.value, isWhole ? choices.length : undefined);
    list.replaceChildren(
      ...shown.map((name, index) => {
        const option = element('div', name, 'search-picker-option');

        option.setAttribute('role', 'option');
        option.onpointerdown = (event) => {
          event.preventDefault();
          pick(name);
        };
        option.onpointermove = () => mark(index);
        return option;
      }),
    );
    if (choices.length && !shown.length) {
      list.append(element('div', l10n.t('No match'), 'search-picker-empty'));
    }
    list.hidden = !choices.length;
    input.setAttribute('aria-expanded', String(!list.hidden));
    if (isFreeText && !list.hidden) {
      place();
      window.addEventListener('scroll', follow, true);
    }
    if (isFreeText) {
      const current = input.value.trim().toLowerCase();

      mark(shown.findIndex((name) => name.toLowerCase() === current));
    } else {
      mark(shown.length ? 0 : -1);
    }
  };

  input.addEventListener('input', () => open());
  input.addEventListener('focus', () => open(isFreeText));
  input.addEventListener('blur', close);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (list.hidden) {
        open(isFreeText);
      } else if (shown.length) {
        const step = event.key === 'ArrowDown' ? 1 : -1;

        mark(active < 0 ? (step > 0 ? 0 : shown.length - 1) : (active + step + shown.length) % shown.length);
      }
      event.preventDefault();
    } else if (event.key === 'Enter') {
      const name = (list.hidden && isFreeText ? undefined : shown[active]) ?? input.value.trim();

      if (name || isFreeText) {
        pick(name);
      }
      event.preventDefault();
    } else if (event.key === 'Escape' && !list.hidden) {
      close();
      event.stopPropagation();
    }
  });

  if (isFreeText) {
    const toggle = element('button', '▾', 'search-picker-toggle');

    toggle.type = 'button';
    toggle.tabIndex = -1;
    toggle.setAttribute('aria-hidden', 'true');
    toggle.onpointerdown = (event) => {
      event.preventDefault();
      if (input.disabled) {
        return;
      }
      const wasOpen = !list.hidden;

      input.focus();
      if (wasOpen) {
        close();
      } else {
        open(true);
      }
    };
    input.addEventListener('pointerdown', () => document.activeElement === input && list.hidden && open(true));
    root.append(toggle);
  }

  return {
    element: root,
    setChoices(names) {
      choices = names;
    },
    getValue: () => input.value.trim(),
    setValue(value) {
      input.value = value;
    },
  };
};
