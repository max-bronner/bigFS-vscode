import { MAX_BIOMES, formatChosenBiomes, searchBiomes, type BiomeChoice } from '../../game/mapgen/biomeChoices';
import { l10n } from '../../core/l10n';
import { element } from '../shared/element';

export interface BiomePickerChoice extends BiomeChoice {
  missing?: number;
}

export interface BiomePicker {
  readonly element: HTMLElement;
  setChoices(choices: readonly BiomePickerChoice[]): void;
  setChosen(chosen: readonly string[]): void;
}

export const createBiomePicker = (onToggle: (id: string) => void): BiomePicker => {
  const root = element('div', undefined, 'biome-picker');
  const button = element('button', undefined, 'biome-picker-button');
  const buttonText = element('span', l10n.t('Auto'));
  const popup = element('div', undefined, 'biome-picker-popup');
  const search = element('input');
  const list = element('div', undefined, 'biome-picker-list');
  const empty = element('div', l10n.t('No biome matches'), 'biome-picker-empty');
  const note = element('div', l10n.t('Up to {0}; clear them all for Auto', MAX_BIOMES), 'biome-picker-note');
  const chosenLine = element('div', undefined, 'biome-picker-chosen');
  let choices: readonly BiomePickerChoice[] = [];
  let chosen: readonly string[] = [];

  button.type = 'button';
  button.id = 'createBiomes';
  button.setAttribute('aria-haspopup', 'true');
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', 'createBiomeList');
  button.append(buttonText, element('span', '▾', 'biome-picker-arrow'));
  popup.id = 'createBiomeList';
  popup.hidden = true;
  popup.setAttribute('role', 'group');
  popup.setAttribute('aria-label', l10n.t('Biomes'));
  search.type = 'search';
  search.placeholder = l10n.t('Search biomes');
  search.setAttribute('aria-label', l10n.t('Search biomes'));
  empty.hidden = true;
  chosenLine.id = 'createBiomesChosen';
  chosenLine.setAttribute('aria-live', 'polite');
  button.setAttribute('aria-describedby', chosenLine.id);
  popup.append(search, list, empty, note);
  root.append(button, popup, chosenLine);

  const boxes = () => [...list.querySelectorAll<HTMLInputElement>('input[type=checkbox]')].filter((box) => !box.closest<HTMLElement>('label')!.hidden);
  const isOpen = () => !popup.hidden;
  const open = () => {
    popup.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    search.focus();
  };
  const close = (refocus: boolean) => {
    popup.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    if (refocus) {
      button.focus();
    }
  };
  const showChosen = () => {
    for (const box of list.querySelectorAll<HTMLInputElement>('input[type=checkbox]')) {
      box.checked = chosen.includes(box.value);
    }
    buttonText.textContent = chosen.length ? l10n.t('{0} chosen', chosen.length) : l10n.t('Auto');
    chosenLine.textContent = formatChosenBiomes(chosen, choices);
  };
  const filter = () => {
    const shown = new Set(searchBiomes(choices, search.value).map((choice) => choice.id));

    for (const label of list.querySelectorAll<HTMLLabelElement>('label')) {
      label.hidden = !shown.has(label.dataset.id ?? '');
    }
    empty.hidden = shown.size > 0;
  };

  button.addEventListener('click', () => (isOpen() ? close(false) : open()));
  button.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' && !isOpen()) {
      event.preventDefault();
      open();
    }
  });
  search.addEventListener('input', filter);
  list.addEventListener('change', (event) => onToggle((event.target as HTMLInputElement).value));
  popup.addEventListener('keydown', (event) => {
    const shown = boxes();
    const at = shown.indexOf(document.activeElement as HTMLInputElement);

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      shown[Math.min(shown.length - 1, at + 1)]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      (at > 0 ? shown[at - 1] : search).focus();
    } else if (event.key === 'Enter' && at >= 0) {
      event.preventDefault();
      shown[at].click();
    }
  });
  root.addEventListener('focusout', (event) => {
    if (isOpen() && !root.contains(event.relatedTarget as Node | null)) {
      close(false);
    }
  });
  document.addEventListener('pointerdown', (event) => {
    if (isOpen() && !root.contains(event.target as Node)) {
      close(false);
    }
  });

  return {
    element: root,
    setChoices(next) {
      const focused = list.contains(document.activeElement) ? (document.activeElement as HTMLInputElement).value : undefined;

      choices = next;
      list.replaceChildren(
        ...choices.map((choice) => {
          const label = element('label', undefined, 'biome-picker-option');
          const box = element('input');

          box.type = 'checkbox';
          box.value = choice.id;
          label.dataset.id = choice.id;
          label.title = choice.missing ? l10n.t('{0} of its terrain types are not in the load order; others stand in', choice.missing) : '';
          label.append(box, ` ${choice.label}${choice.missing ? ' *' : ''}`);
          return label;
        }),
      );
      filter();
      showChosen();
      if (focused !== undefined) {
        list.querySelector<HTMLInputElement>(`input[value="${CSS.escape(focused)}"]`)?.focus();
      }
    },
    setChosen(next) {
      chosen = next;
      showChosen();
    },
  };
};
