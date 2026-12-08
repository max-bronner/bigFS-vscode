import type { BlockField } from '../../game/objects/objectBlocks';
import { createButton } from './createButton';
import { createSelect } from './createSelect';
import { element } from './element';
import { l10n } from '../../core/l10n';

export interface FieldControlOptions {
  write: (value: string) => void;
  focusKey: string;
  list?: string;
}

const createTextInput = (field: BlockField, { write, list }: FieldControlOptions) => {
  const input = element('input');

  input.type = 'text';
  input.value = field.value;
  input.spellcheck = false;
  if (list) {
    input.setAttribute('list', list);
  }
  input.onkeydown = (event) => {
    if (event.key === 'Escape') {
      input.value = field.value;
    }
  };
  input.onchange = () => {
    if (input.value !== field.value) {
      write(input.value);
    }
  };
  return input;
};

const createNumberInput = (field: BlockField, isInteger: boolean, options: FieldControlOptions) => {
  const input = element('input');

  input.type = 'number';
  input.step = isInteger ? '1' : 'any';
  input.value = field.value;
  if (input.value !== field.value) {
    return createTextInput(field, options);
  }
  input.onchange = () => {
    if (input.value !== '' && input.value !== field.value) {
      options.write(input.value);
    }
  };
  return input;
};

const createFlags = (
  field: BlockField,
  values: readonly string[],
  { write, focusKey }: FieldControlOptions,
) => {
  const box = element('span', undefined, 'flags');
  const tokens = field.value.split(/\s+/).filter(Boolean);
  const writeTokens = (next: string[]) => write(next.join(' '));

  tokens.forEach((token, at) => {
    const pill = createButton(`${token} ×`, l10n.t('Remove flag {0}', token), () =>
      writeTokens(tokens.filter((_, other) => other !== at)),
    );

    pill.dataset.focus = `${focusKey}:flag:${token}`;
    pill.className = 'pill';
    pill.disabled = tokens.length === 1;
    box.append(pill);
  });

  const taken = new Set(tokens.map((token) => token.toLowerCase()));
  const add = createSelect(
    values.filter((value) => !taken.has(value.toLowerCase())),
    undefined,
    (value) => value && writeTokens([...tokens, value]),
    l10n.t('Add flag…'),
  );

  add.dataset.focus = `${focusKey}:addFlag`;
  add.setAttribute('aria-label', l10n.t('Add a flag to {0}', field.keyword));
  box.append(add);
  return box;
};

export const createFieldControl = (
  field: BlockField,
  options: FieldControlOptions,
): HTMLElement => {
  const { input } = field;

  switch (input.kind) {
    case 'bool': {
      const box = element('input');

      box.type = 'checkbox';
      box.checked = /^yes$/i.test(field.value);
      box.onchange = () => options.write(box.checked ? 'Yes' : 'No');
      return box;
    }
    case 'number':
      return createNumberInput(field, input.isInteger, options);
    case 'enum':
      return createSelect(input.values, field.value, options.write);
    case 'flags':
      return createFlags(field, input.values, options);
    case 'reference':
      return createTextInput(field, options);
    case 'percent':
    case 'color':
    case 'coord':
    case 'text': {
      const text = createTextInput(field, { ...options, list: undefined });

      if (field.resolved !== undefined) {
        text.title = l10n.t('Stands for: {0}', field.resolved);
      }
      return text;
    }
  }
};
