import { element } from './element';

export const createSelect = (
  values: readonly string[],
  selected: string | undefined,
  onChange: (value: string) => void,
  placeholder?: string,
): HTMLSelectElement => {
  const select = element('select');

  if (placeholder !== undefined) {
    select.append(element('option', placeholder));
    select.options[0].value = '';
  }
  for (const value of values) {
    const option = element('option', value);

    option.value = value;
    option.selected = value.toLowerCase() === selected?.toLowerCase();
    select.append(option);
  }
  select.onchange = () => onChange(select.value);
  return select;
};
