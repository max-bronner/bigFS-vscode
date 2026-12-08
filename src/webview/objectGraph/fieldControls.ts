import type { FieldInput } from '../../game/objects/objectBlocks';
import { PERCENT_LIMITS } from '../../game/objects/fieldLimits';
import type { FieldLimits } from '../../game/objects/fieldLimits';
import { readColorText, readCoordText, writeColorText, writeCoordText } from '../../game/objects/fieldValueText';
import { validateFieldValue } from '../../game/objects/validateFieldValue';
import { formatColorHex } from '../../formats/ini/sageIniColors';
import type { ColorValue } from '../../formats/ini/sageIniColors';
import { l10n } from '../../core/l10n';
import { createFieldControl } from '../shared/createFieldControl';
import { element } from '../shared/element';

export interface FieldControlField {
  keyword: string;
  value: string;
  input: FieldInput;
  resolved?: string;
}

export interface GraphFieldControlOptions {
  write: (value: string) => void;
  focusKey: string;
  label: string;
}

export const isRepeatedEdit = (input: FieldInput): boolean => input.kind === 'flags';

export const describeUnit = (unit: string | undefined): string | undefined => (unit === 'units' ? l10n.t('units') : unit);

interface Validation {
  show(text: string): boolean;
  commit(text: string): void;
}

const createValidation = (input: FieldInput, error: HTMLElement, write: (text: string) => void): Validation => {
  const show = (text: string) => {
    const reason = validateFieldValue(input, text);

    error.textContent = reason ?? '';
    error.hidden = reason === undefined;
    return reason === undefined;
  };

  return {
    show,
    commit: (text) => {
      if (show(text)) {
        write(text);
      }
    },
  };
};

const createNumberField = (text: string, step: number | 'any', label: string, limits?: FieldLimits): HTMLInputElement => {
  const number = element('input');

  number.type = 'number';
  number.step = String(step);
  if (limits?.min !== undefined) {
    number.min = String(limits.min);
  }
  if (limits?.max !== undefined) {
    number.max = String(limits.max);
  }
  number.value = text;
  if (number.value !== text) {
    number.type = 'text';
    number.inputMode = 'decimal';
    number.value = text;
  }
  number.setAttribute('aria-label', label);
  return number;
};

const createError = () => {
  const error = element('span', undefined, 'field-error');

  error.hidden = true;
  error.setAttribute('role', 'alert');
  return error;
};

const createFrame = (parts: HTMLElement[], error: HTMLElement, className = ''): HTMLElement => {
  const frame = element('span', undefined, 'field-control');
  const row = element('span', undefined, `field-inputs ${className}`.trim());

  row.append(...parts);
  frame.append(row, error);
  return frame;
};

const toSliderValue = (text: string, limits: FieldLimits): string => String(Math.min(limits.max!, Math.max(limits.min!, Number(text) || 0)));

const createSliderNumber = (start: string, limits: FieldLimits, isInteger: boolean, options: GraphFieldControlOptions, validation: Validation, error: HTMLElement, format: (number: string) => string) => {
  const slider = element('input', undefined, 'field-slider');
  const number = createNumberField(start, limits.step ?? (isInteger ? 1 : 0.1), options.label, limits);
  const parts: HTMLElement[] = [slider, number];
  const check = () => validation.show(format(number.value));

  slider.type = 'range';
  slider.min = String(limits.min);
  slider.max = String(limits.max);
  slider.step = String(limits.step ?? 'any');
  slider.value = toSliderValue(start, limits);
  slider.tabIndex = 0;
  slider.setAttribute('aria-label', l10n.t('{0}, slider', options.label));
  slider.dataset.focus = `${options.focusKey}:slider`;
  slider.oninput = () => {
    number.value = slider.value;
    check();
  };
  slider.onchange = () => validation.commit(format(slider.value));
  number.oninput = () => {
    if (check() && number.value !== '') {
      slider.value = toSliderValue(number.value, limits);
    }
  };
  number.onchange = () => validation.commit(format(number.value));
  if (limits.unit) {
    parts.push(element('span', describeUnit(limits.unit)!, 'field-unit'));
  }
  return { parts, number };
};

const createNumberControl = (field: FieldControlField, input: Extract<FieldInput, { kind: 'number' | 'percent' }>, options: GraphFieldControlOptions, error: HTMLElement) => {
  const isPercent = input.kind === 'percent';
  const isInteger = input.kind === 'number' && input.isInteger;
  const limits = isPercent ? PERCENT_LIMITS : input.kind === 'number' ? input.limits : undefined;
  const validation = createValidation(input, error, options.write);
  const text = isPercent ? field.value.trim().replace(/%$/, '') : field.value.trim();
  const format = (number: string) => (isPercent ? `${number}%` : number);

  if (limits?.hasSlider && limits.min !== undefined && limits.max !== undefined) {
    const { parts, number } = createSliderNumber(text, limits, isInteger, options, validation, error, format);

    number.dataset.focus = options.focusKey;
    return createFrame(parts, error);
  }

  const number = createNumberField(text, limits?.step ?? (isInteger ? 1 : 0.1), options.label, limits);
  const parts: HTMLElement[] = [number];

  number.dataset.focus = options.focusKey;
  number.oninput = () => validation.show(format(number.value));
  number.onchange = () => validation.commit(format(number.value));
  if (limits?.unit) {
    parts.push(element('span', describeUnit(limits.unit)!, 'field-unit'));
  }
  return createFrame(parts, error);
};

const createColorControl = (field: FieldControlField, value: ColorValue, hasAlpha: boolean, options: GraphFieldControlOptions, error: HTMLElement) => {
  const validation = createValidation({ kind: 'color', hasAlpha }, error, options.write);
  const picker = element('input', undefined, 'field-picker');
  const text = element('input', undefined, 'field-channels');
  const parts: HTMLElement[] = [picker, text];
  const alpha = hasAlpha ? element('input', undefined, 'field-slider') : undefined;
  const fromPicker = () => {
    const hex = picker.value;
    const channel = (at: number) => parseInt(hex.slice(at, at + 2), 16) / 255;

    return writeColorText(field.value, value, { red: channel(1), green: channel(3), blue: channel(5), alpha: alpha ? Number(alpha.value) / 255 : value.color.alpha });
  };

  picker.type = 'color';
  picker.value = formatColorHex(value.color).slice(0, 7);
  picker.dataset.focus = `${options.focusKey}:picker`;
  picker.setAttribute('aria-label', l10n.t('{0}, colour picker', options.label));
  picker.oninput = () => {
    text.value = fromPicker();
    validation.show(text.value);
  };
  picker.onchange = () => validation.commit(fromPicker());
  text.type = 'text';
  text.spellcheck = false;
  text.value = field.value;
  text.size = Math.max(14, field.value.length + 2);
  text.dataset.focus = options.focusKey;
  text.setAttribute('aria-label', options.label);
  text.oninput = () => validation.show(text.value);
  text.onchange = () => validation.commit(text.value);
  if (alpha) {
    alpha.type = 'range';
    alpha.min = '0';
    alpha.max = '255';
    alpha.step = '1';
    alpha.value = String(Math.round(value.color.alpha * 255));
    alpha.dataset.focus = `${options.focusKey}:alpha`;
    alpha.title = l10n.t('Opacity');
    alpha.setAttribute('aria-label', l10n.t('{0}, opacity', options.label));
    alpha.oninput = () => {
      text.value = fromPicker();
      validation.show(text.value);
    };
    alpha.onchange = () => validation.commit(fromPicker());
    parts.splice(1, 0, alpha);
  }
  return createFrame(parts, error, 'field-colour');
};

const createCoordControl = (field: FieldControlField, options: GraphFieldControlOptions, error: HTMLElement) => {
  const validation = createValidation(field.input, error, options.write);
  const start = readCoordText(field.value)!;
  const axes = (['x', 'y', 'z'] as const).map((axis) => ({ axis, number: createNumberField(start[axis], 'any', `${options.label}: ${axis.toUpperCase()}`) }));
  const toText = () => writeCoordText(field.value, { x: axes[0].number.value, y: axes[1].number.value, z: axes[2].number.value });
  const parts = axes.flatMap(({ axis, number }) => {
    number.dataset.focus = axis === 'x' ? options.focusKey : `${options.focusKey}:${axis}`;
    number.oninput = () => validation.show(toText());
    number.onchange = () => validation.commit(toText());
    return [element('span', axis.toUpperCase(), 'field-axis'), number];
  });

  return createFrame(parts, error, 'field-coord');
};

const createFlagsControl = (field: FieldControlField, values: readonly string[], options: GraphFieldControlOptions, error: HTMLElement) => {
  const validation = createValidation(field.input, error, options.write);
  const search = element('input', undefined, 'field-search');
  const list = element('div', undefined, 'flag-list');
  const tokens = field.value.split(/\s+/).filter(Boolean);
  const taken = new Set(tokens.map((token) => token.toLowerCase()));
  const boxes = values.map((flag) => {
    const label = element('label', undefined, 'flag-choice');
    const box = element('input');

    box.type = 'checkbox';
    box.checked = taken.has(flag.toLowerCase());
    box.dataset.focus = `${options.focusKey}:flag:${flag}`;
    box.onchange = () => {
      const kept = tokens.filter((token) => token.toLowerCase() !== flag.toLowerCase());

      validation.commit((box.checked ? [...kept, flag] : kept).join(' '));
    };
    label.append(box, element('span', flag));
    list.append(label);
    return { flag, label };
  });

  search.type = 'search';
  search.placeholder = l10n.t('Search flags');
  search.spellcheck = false;
  search.dataset.focus = options.focusKey;
  search.setAttribute('aria-label', l10n.t('Search the flags of {0}', options.label));
  search.oninput = () => {
    const wanted = search.value.trim().toLowerCase();

    for (const { flag, label } of boxes) {
      label.hidden = !flag.toLowerCase().includes(wanted);
    }
  };
  list.setAttribute('role', 'group');
  list.setAttribute('aria-label', options.label);
  const frame = createFrame([search], error, 'field-flags');

  frame.insertBefore(list, error);
  return frame;
};

const createPlainControl = (field: FieldControlField, options: GraphFieldControlOptions, error: HTMLElement) => {
  const validation = createValidation(field.input, error, options.write);
  const control = createFieldControl(
    { line: 0, keyword: field.keyword, value: field.value, input: field.input, resolved: field.resolved },
    { write: validation.commit, focusKey: options.focusKey },
  );

  control.setAttribute('aria-label', options.label);
  control.dataset.focus ??= options.focusKey;
  if (control instanceof HTMLInputElement && control.type !== 'checkbox') {
    control.addEventListener('input', () => validation.show(control.value));
  }
  return createFrame([control], error);
};

export const createGraphFieldControl = (field: FieldControlField, options: GraphFieldControlOptions): HTMLElement => {
  const error = createError();
  const { input } = field;

  switch (input.kind) {
    case 'number':
    case 'percent':
      return createNumberControl(field, input, options, error);
    case 'color': {
      const color = readColorText(field.value);

      return color ? createColorControl(field, color, input.hasAlpha, options, error) : createPlainControl({ ...field, input: { kind: 'text' } }, options, error);
    }
    case 'coord':
      return readCoordText(field.value) ? createCoordControl(field, options, error) : createPlainControl({ ...field, input: { kind: 'text' } }, options, error);
    case 'flags':
      return createFlagsControl(field, input.values, options, error);
    default:
      return createPlainControl(field, options, error);
  }
};
