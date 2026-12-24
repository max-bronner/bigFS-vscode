import { element } from '../shared/element';

export interface ToolOptionField {
  readonly wrapper: HTMLElement;
  show(): void;
}

export interface NumberOptionSpec {
  label: string;
  title: string;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  placeholder?: string;
}

export const createNumberOption = <V extends number | undefined>(spec: NumberOptionSpec, read: () => V, write: (value: V) => void): ToolOptionField => {
  const { label, title, min, max, step = 1, suffix, placeholder } = spec;
  const wrapper = element('label', undefined, 'tool-option');
  const input = element('input');
  const show = () => {
    const value = read();

    input.value = value === undefined ? '' : String(value);
  };

  input.type = 'number';
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.title = title;
  if (placeholder !== undefined) {
    input.placeholder = placeholder;
  }
  input.setAttribute('aria-label', label);
  input.onchange = () => {
    const typed = Number(input.value);
    const value = step === 1 ? Math.round(typed) : typed;

    if (placeholder !== undefined && input.value.trim() === '') {
      write(undefined as V);
    } else if (Number.isFinite(value)) {
      write(Math.min(Math.max(value, min), max) as V);
    }
    show();
  };
  wrapper.append(`${label} `, input, ...(suffix ? [suffix] : []));
  return { wrapper, show };
};

export const createSelectOption = <T extends string | number>(
  label: string,
  title: string,
  choices: readonly { value: T; label: string }[],
  read: () => T,
  write: (value: T) => void,
): ToolOptionField => {
  const wrapper = element('label', undefined, 'tool-option');
  const select = element('select');

  select.append(...choices.map((choice) => Object.assign(element('option', choice.label), { value: String(choice.value) })));
  select.title = title;
  select.setAttribute('aria-label', label);
  select.onchange = () => {
    const chosen = choices.find((choice) => String(choice.value) === select.value);

    if (chosen) {
      write(chosen.value);
    }
  };
  wrapper.append(`${label} `, select);
  return { wrapper, show: () => (select.value = String(read())) };
};
