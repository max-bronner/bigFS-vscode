import { l10n } from '../../core/l10n';
import type { EffectField } from '../../game/fx/composedEffect';
import { getStartedKind } from '../../game/fx/composedEffect';
import { createColourPicker } from '../shared/createColourPicker';
import { filterChoices } from '../shared/createSearchPicker';
import { element } from '../shared/element';
import { chooseFieldControl, formatFieldNumber, readColourValue, readCoordValue, readRangeValue } from './chooseFieldControl';
import type { SliderScale } from './chooseFieldControl';
import { edit, findDefinition, requestNames, select, state } from './page';
import { dropScheduledPreview, schedulePreview } from './schedulePreview';
import { openTexturePicker } from './texturePicker';

export interface FieldPlace {
  definition: string;
  block: number;
}

const commitField = (place: FieldPlace, field: EffectField, value: string | undefined) => {
  dropScheduledPreview();
  if ((value ?? '') === (field.value ?? '') && field.line !== undefined) {
    return;
  }
  edit({ kind: 'setField', definition: place.definition, block: place.block, field: field.name, line: field.line, value });
};

const previewField = (place: FieldPlace, field: EffectField, value: string) =>
  schedulePreview({ kind: 'previewField', definition: place.definition, block: place.block, field: field.name, line: field.line, value });

const createNumberBox = (value: number, step: number, label: string, onCommit: (value: number) => void, onInput?: (value: number) => void) => {
  const box = element('input');

  box.type = 'number';
  box.step = String(step);
  box.value = formatFieldNumber(value);
  box.setAttribute('aria-label', label);
  box.addEventListener('input', () => {
    const typed = Number(box.value);

    if (box.value.trim() && Number.isFinite(typed)) {
      onInput?.(typed);
    }
  });
  box.addEventListener('change', () => {
    const typed = Number(box.value);

    if (Number.isFinite(typed)) {
      onCommit(typed);
    }
  });
  return box;
};

const createSlider = (scale: SliderScale, value: number, label: string, onInput: (value: number) => void, onCommit: (value: number) => void) => {
  const slider = element('input');

  slider.type = 'range';
  slider.min = String(Math.min(scale.min, value));
  slider.max = String(Math.max(scale.max, value));
  slider.step = String(scale.step);
  slider.value = String(value);
  slider.setAttribute('aria-label', label);
  slider.addEventListener('input', () => onInput(Number(slider.value)));
  slider.addEventListener('change', () => onCommit(Number(slider.value)));
  return slider;
};

const createNamePicker = (value: string, references: string | undefined, label: string, onCommit: (name: string) => void) => {
  const root = element('div', undefined, 'name-picker');
  const box = element('input');
  const list = element('div', undefined, 'name-list');
  let shown: string[] = [];
  let active = -1;

  box.type = 'text';
  box.value = value;
  box.spellcheck = false;
  box.setAttribute('aria-label', label);
  box.setAttribute('role', 'combobox');
  list.hidden = true;
  list.setAttribute('role', 'listbox');

  const close = () => {
    list.hidden = true;
    box.setAttribute('aria-expanded', 'false');
  };
  const fill = () => {
    if (!references) {
      return;
    }
    requestNames(references);
    shown = filterChoices(state.names.get(references) ?? [], box.value === value ? '' : box.value, 60);
    active = -1;
    list.replaceChildren(
      ...shown.map((name) => {
        const option = element('div', name);

        option.setAttribute('role', 'option');
        option.addEventListener('pointerdown', (event) => {
          event.preventDefault();
          box.value = name;
          close();
          onCommit(name);
        });
        return option;
      }),
    );
    list.hidden = !shown.length;
    box.setAttribute('aria-expanded', String(!list.hidden));
  };

  box.addEventListener('focus', fill);
  box.addEventListener('input', fill);
  box.addEventListener('blur', () => {
    close();
    if (box.value.trim() !== value) {
      onCommit(box.value.trim());
    }
  });
  box.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      active = Math.max(0, Math.min(shown.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1)));
      [...list.children].forEach((child, at) => child.setAttribute('aria-selected', String(at === active)));
      list.children[active]?.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (active >= 0 && shown[active]) {
        box.value = shown[active];
      }
      close();
      box.blur();
    } else if (event.key === 'Escape') {
      box.value = value;
      close();
    }
  });
  root.append(box, list);
  return root;
};

const createControl = (field: EffectField, place: FieldPlace): HTMLElement[] => {
  const control = chooseFieldControl(field.descriptor);
  const shownValue = field.value ?? field.descriptor.defaultValue ?? '';
  const commit = (value: string | undefined) => commitField(place, field, value);
  const preview = (value: string) => previewField(place, field, value);
  const label = field.name;

  switch (control.kind) {
    case 'number': {
      const value = Number(shownValue) || 0;
      const box = createNumberBox(
        value,
        control.step,
        label,
        (typed) => commit(formatFieldNumber(control.isInteger ? Math.round(typed) : typed)),
        (typed) => preview(formatFieldNumber(typed)),
      );
      const slider = createSlider(
        control,
        value,
        label,
        (moved) => {
          box.value = formatFieldNumber(moved);
          preview(formatFieldNumber(moved));
        },
        (moved) => commit(formatFieldNumber(moved)),
      );

      return [slider, box];
    }
    case 'range': {
      const [low, high] = readRangeValue(shownValue) ?? [0, 0];
      const write = (a: number, b: number) => `${formatFieldNumber(a)} ${formatFieldNumber(b)}`;
      const lowBox = createNumberBox(
        low,
        control.step,
        `${label} ${l10n.t('low')}`,
        (typed) => commit(write(typed, Math.max(typed, high))),
        (typed) => preview(write(typed, Math.max(typed, high))),
      );
      const highBox = createNumberBox(
        high,
        control.step,
        `${label} ${l10n.t('high')}`,
        (typed) => commit(write(Math.min(low, typed), typed)),
        (typed) => preview(write(Math.min(low, typed), typed)),
      );
      return [lowBox, element('span', '–', 'axis'), highBox];
    }
    case 'coord': {
      const values = readCoordValue(shownValue, control.axes);
      const write = (next: number[]) => control.axes.map((axis, at) => `${axis}:${formatFieldNumber(next[at])}`).join(' ');

      return control.axes.flatMap((axis, at) => [
        element('span', axis, 'axis'),
        createNumberBox(
          values[at],
          control.step,
          `${label} ${axis}`,
          (typed) => commit(write(values.map((each, index) => (index === at ? typed : each)))),
          (typed) => preview(write(values.map((each, index) => (index === at ? typed : each)))),
        ),
      ]);
    }
    case 'colour': {
      const [red, green, blue] = readColourValue(shownValue);
      const write = (colour: { red: number; green: number; blue: number }) =>
        `R:${Math.round(colour.red * 255)} G:${Math.round(colour.green * 255)} B:${Math.round(colour.blue * 255)}`;
      const picker = createColourPicker({
        value: { red: red / 255, green: green / 255, blue: blue / 255, alpha: 1 },
        label,
        shouldCommitOnClose: true,
        onInput: (colour) => preview(write(colour)),
        onChange: (colour) => commit(write(colour)),
      });

      return [picker.element, element('span', write({ red: red / 255, green: green / 255, blue: blue / 255 }), 'axis')];
    }
    case 'flag': {
      const box = element('input');

      box.type = 'checkbox';
      box.checked = /^yes$/i.test(shownValue.trim());
      box.setAttribute('aria-label', label);
      box.addEventListener('change', () => commit(box.checked ? 'Yes' : 'No'));
      return [box];
    }
    case 'enum': {
      const menu = element('select');
      const values = control.values.some((each) => each.toLowerCase() === shownValue.toLowerCase()) || !shownValue ? control.values : [shownValue, ...control.values];

      menu.append(...values.map((each) => new Option(each, each, false, each.toLowerCase() === shownValue.toLowerCase())));
      menu.setAttribute('aria-label', label);
      menu.addEventListener('change', () => commit(menu.value));
      return [menu];
    }
    case 'reference':
    case 'texture': {
      const references = control.kind === 'texture' ? 'texture' : control.references;
      const started = control.kind === 'reference' ? getStartedKind(control.references) : undefined;
      const picker = createNamePicker(field.value ?? '', references, label, (name) => {
        if (started && name) {
          edit({ kind: 'setReference', definition: place.definition, block: place.block, field: field.name, line: field.line, name });
        } else {
          commit(name || undefined);
        }
      });
      const parts: HTMLElement[] = [];

      if (control.kind === 'texture') {
        const image = element('img', undefined, 'texture-thumb');
        const source = state.preview.textures[(field.value ?? '').toLowerCase()];

        image.alt = '';
        if (source) {
          image.src = source;
        }
        image.title = field.value ? (source ? field.value : l10n.t('{0} was not found', field.value)) : l10n.t('No texture');
        if (findDefinition(place.definition)?.kind === 'particleSystem') {
          const button = element('button', undefined, 'texture-thumb-button');

          button.type = 'button';
          button.title = l10n.t('Pick a texture… ({0})', image.title);
          button.setAttribute('aria-label', l10n.t('Pick a texture…'));
          button.setAttribute('aria-haspopup', 'dialog');
          button.append(image);
          button.addEventListener('click', () =>
            openTexturePicker({ anchor: button, definition: place.definition, current: field.value, onPick: (name) => commit(name) }),
          );
          parts.push(button);
        } else {
          parts.push(image);
        }
      }
      parts.push(picker);

      const target = field.references.find((each) => each.target)?.target;

      if (target) {
        const go = element('button', '→', 'reference-go');

        go.title = l10n.t('Select {0}', field.references[0].name);
        go.addEventListener('click', () => select({ definition: target }));
        parts.push(go);
      }
      return parts;
    }
    default: {
      const box = element('input');

      box.type = 'text';
      box.value = field.value ?? '';
      box.placeholder = field.descriptor.defaultValue ?? '';
      box.spellcheck = false;
      box.setAttribute('aria-label', label);
      box.addEventListener('change', () => commit(box.value.trim() || undefined));
      return [box];
    }
  }
};

export const createFieldRow = (field: EffectField, place: FieldPlace, isLocked = false): HTMLElement => {
  const isWritten = field.line !== undefined;
  const row = element('div', undefined, `field-row${isWritten ? '' : ' unwritten'}`);
  const name = element('span', field.name, 'field-name');
  const value = element('div', undefined, 'field-value');
  const reset = element('button', '↺', 'field-reset');

  name.title = isWritten
    ? `${field.name} = ${field.value ?? ''}`
    : field.descriptor.defaultValue !== undefined
      ? l10n.t('{0} is not written; the default {1} holds', field.name, field.descriptor.defaultValue)
      : l10n.t('{0} is not written', field.name);
  if (field.descriptor.unit) {
    name.title += ` (${field.descriptor.unit})`;
  }
  value.append(...createControl(field, place));
  value.querySelectorAll<HTMLElement>('input, select, button, [tabindex]').forEach((each, at) => {
    each.dataset.focusKey = `${place.definition}:${field.name}:${at}`;
    if (each instanceof HTMLInputElement) {
      each.dataset.rendered = each.value;
    }
    if (isLocked) {
      each.toggleAttribute('disabled', true);
    }
  });
  reset.title = l10n.t('Reset: remove the line, so the default holds');
  reset.dataset.focusKey = `${place.definition}:${field.name}:reset`;
  reset.disabled = !isWritten || isLocked;
  reset.addEventListener('click', () => commitField(place, field, undefined));
  row.append(name, value, reset);
  return row;
};
