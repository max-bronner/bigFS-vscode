import { element } from '../shared/element';

export interface Slider {
  readonly element: HTMLLabelElement;
  readonly input: HTMLInputElement;
  value: number;
}

export interface SliderOptions {
  min: number;
  max: number;
  step: number;
  value: number;
  format?(value: number): string;
  onInput(): void;
}

export const createSlider = (label: string, options: SliderOptions): Slider => {
  const root = element('label', undefined, 'slider');
  const input = element('input');
  const shown = element('output');
  const show = () => {
    shown.textContent = options.format ? options.format(Number(input.value)) : input.value;
  };

  input.type = 'range';
  input.min = String(options.min);
  input.max = String(options.max);
  input.step = String(options.step);
  input.value = String(options.value);
  input.oninput = () => {
    show();
    options.onInput();
  };
  root.append(element('span', label), input, shown);
  show();
  return {
    element: root,
    input,
    get value() {
      return Number(input.value);
    },
    set value(value: number) {
      input.value = String(value);
      show();
    },
  };
};
