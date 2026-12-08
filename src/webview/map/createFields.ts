import { element } from '../shared/element';

export const createFieldRow = (label: string, control: HTMLElement, title: string): HTMLElement => {
  const row = element('div', undefined, 'create-field');
  const name = element('label', label);
  const id = `create-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

  control.id ||= id;
  name.htmlFor = control.id;
  row.title = title;
  row.append(name, control);
  return row;
};

export const createSelect = <T extends string | number>(options: readonly { value: T; label: string }[]): HTMLSelectElement => {
  const select = element('select');

  for (const { value, label } of options) {
    const option = element('option', label);

    option.value = String(value);
    select.append(option);
  }
  return select;
};

export const createNumberField = (low: number, high: number, step = 1): HTMLInputElement => {
  const input = element('input');

  input.type = 'number';
  input.min = String(low);
  input.max = String(high);
  input.step = String(step);
  return input;
};
