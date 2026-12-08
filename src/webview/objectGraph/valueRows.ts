import type { GraphNode, GraphRow, ObjectGraph } from '../../game/objects/objectGraph';
import { toFieldInput } from '../../game/objects/objectGraph';
import type { MeasuredRow } from '../../game/objects/objectGraphLayout';
import { readColorText } from '../../game/objects/fieldValueText';
import { validateFieldValue } from '../../game/objects/validateFieldValue';
import { formatColorHex } from '../../formats/ini/sageIniColors';
import { l10n } from '../../core/l10n';
import { formatCount } from '../../core/messages';
import { createSelect } from '../shared/createSelect';
import { element } from '../shared/element';
import { describeUnit } from './fieldControls';

export interface ValueRowHandlers {
  writeRow(node: GraphNode, row: GraphRow, text: string): void;
  inspectField(node: GraphNode, row?: GraphRow): void;
}

export const createLabelRow = (measured: MeasuredRow): HTMLElement => {
  const view = element('div', measured.label, 'row value-label');

  view.style.top = `${measured.top}px`;
  return view;
};

export const createHiddenRow = (node: GraphNode, measured: MeasuredRow, handlers: Pick<ValueRowHandlers, 'inspectField'>): HTMLElement => {
  const count = measured.hiddenCount ?? 0;
  const view = element('div', undefined, 'row value-more');
  const button = element('button', formatCount(count, l10n.t('more value in the inspector'), l10n.t('more values in the inspector')), 'link');

  view.style.top = `${measured.top}px`;
  button.type = 'button';
  button.tabIndex = -1;
  button.dataset.focus = `more:${node.id}`;
  button.title = l10n.t('Open the inspector, which lists every field of {0}', node.title);
  button.onclick = () => handlers.inspectField(node);
  view.append(button);
  return view;
};

const createValueButton = (node: GraphNode, row: GraphRow, handlers: ValueRowHandlers): HTMLElement => {
  const value = row.value.trim();
  const button = element('button', undefined, 'value-open');
  const colour = row.input.kind === 'color' ? readColorText(value) : undefined;

  button.type = 'button';
  button.tabIndex = -1;
  button.dataset.focus = `value:${node.id}:${row.line}`;
  button.title = l10n.t('Click to change {0} in the inspector', row.keyword);
  if (colour) {
    const swatch = element('span', undefined, 'swatch');

    swatch.style.background = formatColorHex(colour.color);
    button.append(swatch);
  }
  button.append(element('span', value, 'value-text'));
  button.onclick = () => handlers.inspectField(node, row);
  return button;
};

const createInlineControl = (node: GraphNode, row: GraphRow, inputValues: ObjectGraph['inputValues'], handlers: ValueRowHandlers): HTMLElement => {
  const isLocked = node.place?.isReadOnly ?? true;
  const input = toFieldInput(row, inputValues);
  const value = row.value.trim();
  const key = `value:${node.id}:${row.line}`;
  const write = (text: string) => handlers.writeRow(node, row, text);

  if (isLocked) {
    return createValueButton(node, row, handlers);
  }
  switch (input.kind) {
    case 'bool': {
      const box = element('input', undefined, 'value-toggle');

      box.type = 'checkbox';
      box.checked = /^yes$/i.test(value);
      box.dataset.focus = key;
      box.tabIndex = -1;
      box.setAttribute('aria-label', row.keyword);
      box.onchange = () => write(box.checked ? 'Yes' : 'No');
      return box;
    }
    case 'enum': {
      const select = createSelect(input.values, value, write);

      select.className = 'value-select';
      select.dataset.focus = key;
      select.tabIndex = -1;
      select.setAttribute('aria-label', row.keyword);
      return select;
    }
    case 'number': {
      const number = element('input', undefined, 'value-number-input');
      const unit = describeUnit(input.limits?.unit);
      const box = element('span', undefined, 'value-inline');

      number.type = 'number';
      number.step = String(input.limits?.step ?? (input.isInteger ? 1 : 0.1));
      number.value = value;
      if (number.value !== value) {
        return createValueButton(node, row, handlers);
      }
      number.tabIndex = -1;
      number.dataset.focus = key;
      number.setAttribute('aria-label', row.keyword);
      number.oninput = () => {
        const reason = validateFieldValue(input, number.value);

        number.setCustomValidity(reason ?? '');
        number.classList.toggle('invalid', reason !== undefined);
        number.title = reason ?? '';
      };
      number.onchange = () => {
        if (validateFieldValue(input, number.value) === undefined && number.value !== value) {
          write(number.value);
        }
      };
      box.append(number, ...(unit ? [element('span', unit, 'field-unit')] : []));
      return box;
    }
    default:
      return createValueButton(node, row, handlers);
  }
};

export const createValueRow = (node: GraphNode, measured: MeasuredRow, inputValues: ObjectGraph['inputValues'], handlers: ValueRowHandlers): HTMLElement => {
  const row = measured.value!;
  const view = element('div', undefined, 'row value-row');

  view.style.top = `${measured.top}px`;
  view.dataset.line = String(row.line);
  view.append(element('span', row.keyword, 'keyword'), createInlineControl(node, row, inputValues, handlers));
  return view;
};
