import type { NumericField } from '../../formats/particles/particleValueEdits';
import type { RgbaColour } from '../../core/rgbaColour';
import { showPendingChanges } from './headerMenus';
import { $, post } from './page';
import type { SceneMessage } from './protocol';
import { groupFieldRows } from './groupFieldRows';
import type { FieldRow } from './groupFieldRows';
import { createColourPicker } from '../shared/createColourPicker';
import type { ColourPicker } from '../shared/createColourPicker';
import { l10n } from '../../core/l10n';

const sliderSpan = (field: NumericField): [number, number, number] => {
  const key = field.keyword.toLowerCase();
  const value = field.value;

  if (/^color[1-8]$/.test(key) && field.part !== 'frame') {
    return [0, 255, 1];
  }
  if (/^alpha[1-8]$/.test(key) && field.part !== 'frame') {
    return [0, 1, 0.01];
  }
  if (/damping/.test(key)) {
    return [0, Math.max(1.2, value * 1.5), 0.001];
  }
  if (/angle/.test(key) && !/rate/.test(key)) {
    return [-6.2832, 6.2832, 0.01];
  }
  if (field.integer) {
    return [Math.min(0, value * 2), Math.max(10, Math.abs(value) * 3), 1];
  }

  const width = Math.max(1, Math.abs(value) * 3);

  return [value < 0 ? -width : Math.min(0, value - width), width, width / 500];
};

let colourPickers: { picker: ColourPicker; channels: readonly NumericField[] }[] = [];

const sendValue = (field: NumericField, raw: number): number | undefined => {
  if (!Number.isFinite(raw)) {
    return undefined;
  }

  const value = field.integer ? Math.round(raw) : raw;

  post({ kind: 'set', id: field.id, value });
  return value;
};

const createLineLabel = (text: string, field: NumericField): HTMLLabelElement => {
  const label = document.createElement('label');

  label.textContent = text;
  label.title = l10n.t('Line {0}, written {1}. Click to show it in the file.', field.line + 1, field.value);
  label.onclick = () => post({ kind: 'reveal', line: field.line });
  return label;
};

const createRowReset = (fields: readonly NumericField[]): HTMLButtonElement => {
  const button = document.createElement('button');

  button.className = 'field-reset';
  button.textContent = '↺';
  button.title = l10n.t('Back to the value written');
  button.setAttribute('aria-label', l10n.t('Back to the value written'));
  button.onclick = () => post({ kind: 'resetValues', ids: fields.map((field) => field.id) });
  return button;
};

const createNumber = (field: NumericField, value: number, step: number): HTMLInputElement => {
  const number = document.createElement('input');

  number.type = 'number';
  number.step = String(step);
  number.value = String(value);
  number.dataset.id = field.id;
  return number;
};

const readColour = (channels: readonly NumericField[], values: SceneMessage['values']): RgbaColour => {
  const [red, green, blue] = channels.map((channel) => (values[channel.id] ?? channel.value) / 255);

  return { red, green, blue, alpha: 1 };
};

const createFieldRow = (field: NumericField, scene: SceneMessage): HTMLElement => {
  const row = document.createElement('div');
  const current = scene.values[field.id] ?? field.value;
  const [min, max, step] = sliderSpan(field);
  const range = document.createElement('input');
  const number = createNumber(field, current, step);
  const send = (raw: number) => {
    const value = sendValue(field, raw);

    if (value !== undefined) {
      range.value = String(value);
      number.value = String(value);
      row.classList.toggle('changed', value !== field.value);
    }
  };

  row.className = 'field';
  row.classList.toggle('changed', scene.values[field.id] !== undefined);
  row.dataset.ids = field.id;
  range.type = 'range';
  range.min = String(Math.min(min, current));
  range.max = String(Math.max(max, current));
  range.step = String(step);
  range.value = String(current);
  range.dataset.id = field.id;
  range.oninput = () => send(Number(range.value));
  number.onchange = () => send(Number(number.value));
  row.append(createLineLabel(field.keyword + (field.part ? ' ' + field.part : ''), field), range, number, createRowReset([field]));
  return row;
};

const createColourRow = (row: Extract<FieldRow, { kind: 'colour' }>, scene: SceneMessage): HTMLElement => {
  const view = document.createElement('div');
  const parts = document.createElement('span');
  const channels = [row.red, row.green, row.blue];
  const fields = [...channels, ...(row.frame ? [row.frame] : [])];
  const numbers = fields.map((field) => createNumber(field, scene.values[field.id] ?? field.value, 1));
  const showChanged = () => view.classList.toggle('changed', fields.some((field, index) => Number(numbers[index].value) !== field.value));
  const picker = createColourPicker({
    value: readColour(channels, scene.values),
    label: row.keyword,
    onInput: (colour) => {
      [colour.red, colour.green, colour.blue].forEach((channel, index) => {
        const byte = Math.round(channel * 255);

        if (Number(numbers[index].value) !== byte) {
          numbers[index].value = String(byte);
          sendValue(channels[index], byte);
        }
      });
      showChanged();
    },
  });

  view.className = 'field colour-field';
  view.classList.toggle('changed', fields.some((field) => scene.values[field.id] !== undefined));
  view.dataset.ids = fields.map((field) => field.id).join(' ');
  parts.className = 'colour-parts';
  numbers.forEach((number, index) => {
    const field = fields[index];

    number.title = field.part === 'frame' ? l10n.t('Frame') : l10n.t('{0}, 0 to 255', field.part);
    number.setAttribute('aria-label', `${row.keyword} ${field.part}`);
    number.onchange = () => {
      const value = sendValue(field, Number(number.value));

      if (value === undefined) {
        return;
      }
      number.value = String(value);
      picker.value = readColour(channels, Object.fromEntries(channels.map((channel, at) => [channel.id, Number(numbers[at].value)])));
      showChanged();
    };
  });
  parts.append(picker.element, ...numbers.slice(0, 3));
  view.append(createLineLabel(row.keyword, row.red), parts, numbers[3] ?? document.createElement('span'), createRowReset(fields));
  colourPickers.push({ picker, channels });
  return view;
};

const fillInPlace = (container: HTMLElement, scene: SceneMessage): void => {
  for (const input of container.querySelectorAll<HTMLInputElement>('input[data-id]')) {
    const field = scene.fields.find((each) => each.id === input.dataset.id);

    if (field && input !== document.activeElement) {
      input.value = String(scene.values[field.id] ?? field.value);
    }
  }
  for (const row of container.querySelectorAll<HTMLElement>('.field[data-ids]')) {
    row.classList.toggle('changed', row.dataset.ids!.split(' ').some((id) => scene.values[id] !== undefined));
  }
  for (const { picker, channels } of colourPickers) {
    if (!picker.isOpen) {
      picker.value = readColour(channels, scene.values);
    }
  }
};

export const renderFields = (scene: SceneMessage): void => {
  const container = $('fields');
  const pending = Object.keys(scene.values).length + scene.keys.length + (scene.isRestored ? 1 : 0);
  const groups = new Map<string, NumericField[]>();

  showPendingChanges(pending);
  for (const field of scene.fields) {
    const group = field.module || scene.root?.name || '';

    groups.set(group, [...(groups.get(group) ?? []), field]);
  }

  const active = (document.activeElement as HTMLElement | null)?.dataset?.id;
  const isEditing =
    colourPickers.some(({ picker }) => picker.isOpen && container.contains(picker.element)) ||
    (active !== undefined && container.querySelector(`[data-id="${CSS.escape(active)}"]`) !== null);

  if (isEditing) {
    fillInPlace(container, scene);
    return;
  }
  colourPickers = [];
  container.replaceChildren(
    ...[...groups].flatMap(([group, fields]) => {
      const heading = document.createElement('h3');

      heading.textContent = group;
      return [
        heading,
        ...groupFieldRows(fields).map((row) => (row.kind === 'colour' ? createColourRow(row, scene) : createFieldRow(row.field, scene))),
      ];
    }),
  );
};
