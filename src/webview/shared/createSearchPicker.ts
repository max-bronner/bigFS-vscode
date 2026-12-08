import { element } from './element';
import { l10n } from '../../core/l10n';

const MAX_SHOWN = 200;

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
}

let pickerCount = 0;

export const createSearchPicker = ({ placeholder, label, onPick }: SearchPickerOptions): SearchPicker => {
  const root = element('div', undefined, 'search-picker');
  const input = element('input');
  const list = element('div', undefined, 'search-picker-list');
  const id = `search-picker-${++pickerCount}`;
  let choices: readonly string[] = [];
  let shown: string[] = [];
  let active = -1;

  input.type = 'search';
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

  const close = () => {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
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
  const open = () => {
    shown = filterChoices(choices, input.value);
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
    mark(shown.length ? 0 : -1);
  };

  input.addEventListener('input', open);
  input.addEventListener('focus', open);
  input.addEventListener('blur', close);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (list.hidden) {
        open();
      } else if (shown.length) {
        mark((active + (event.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length);
      }
      event.preventDefault();
    } else if (event.key === 'Enter') {
      const name = shown[active] ?? input.value.trim();

      if (name) {
        pick(name);
      }
      event.preventDefault();
    } else if (event.key === 'Escape' && !list.hidden) {
      close();
      event.stopPropagation();
    }
  });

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
