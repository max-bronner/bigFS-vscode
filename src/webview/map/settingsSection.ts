import { element } from '../shared/element';
import { readNumber } from './mapModel';
import { sendEdit, vscode } from './messaging';
import type { MapStringsMessage } from './protocol';
import { state } from './state';
import { l10n } from '../../core/l10n';

export const TIME_OF_DAY_NAMES = ['', l10n.t('Morning'), l10n.t('Afternoon'), l10n.t('Evening'), l10n.t('Night')];

const WEATHERS = [l10n.t('Normal'), l10n.t('Snowy')];

const CAMERA_FIELDS: readonly [key: string, label: string][] = [
  ['cameraGroundMinHeight', l10n.t('Zoom in to')],
  ['cameraGroundMaxHeight', l10n.t('Zoom out to')],
  ['cameraMaxHeight', l10n.t('Max height')],
  ['cameraPitchAngle', l10n.t('Pitch')],
  ['cameraYawAngle', l10n.t('Yaw')],
  ['cameraScrollSpeedScalar', l10n.t('Scroll speed')],
];

let strings: MapStringsMessage | undefined;

export const receiveMapStrings = (message: MapStringsMessage): void => {
  strings = message;
};

const createRow = (label: string, control: HTMLElement): HTMLDivElement => {
  const row = element('div', undefined, 'field');

  row.append(element('label', label), control);
  return row;
};

const readWorld = (key: string) => state.map.worldInfo.find((entry) => entry.key === key)?.value;

const createStrings = (): HTMLElement[] => {
  const name = element('input');
  const description = element('textarea');
  const write = element('button', l10n.t('Write map.str'), 'field-button');
  const where = element('p', undefined, 'muted');

  name.value = strings?.name ?? '';
  name.placeholder = l10n.t('Shown in the skirmish map list');
  description.value = strings?.description ?? '';
  description.rows = 3;
  description.placeholder = l10n.t('Shown under the map list');
  write.type = 'button';
  write.disabled = state.readOnly || !strings;
  write.title = l10n.t('Writes the name and description into map.str beside the map now, not with the map\'s save');
  write.onclick = () => {
    if (!name.value.trim()) {
      name.classList.add('invalid');
      return;
    }
    name.classList.remove('invalid');
    vscode.postMessage({ kind: 'saveMapStrings', name: name.value, description: description.value });
  };
  where.textContent = strings
    ? l10n.t('{0} and {1}/Desc in {2} map.str beside the map', strings.key, strings.key, strings.hasFile ? 'the' : l10n.t('a new'))
    : l10n.t('Reading map.str…');

  const actions = element('div', undefined, 'field-row');

  actions.append(write);
  return [createRow(l10n.t('Name'), name), createRow(l10n.t('Description'), description), createRow('', actions), where];
};

const createWeather = (): HTMLDivElement => {
  const select = element('select');
  const value = readWorld('weather');
  const current = value?.type === 'int' ? value.value : 0;

  WEATHERS.forEach((weather, code) => {
    const option = element('option', weather);

    option.value = String(code);
    option.selected = code === current;
    select.append(option);
  });
  if (!WEATHERS[current]) {
    select.prepend(Object.assign(element('option', l10n.t('unknown ({0})', current)), { selected: true, value: String(current) }));
  }
  select.disabled = state.readOnly;
  select.onchange = () =>
    sendEdit({
      kind: 'property',
      owner: 'world',
      key: 'weather',
      value: { type: 'int', value: Number(select.value) },
      label: l10n.t('Set weather to {0}', WEATHERS[Number(select.value)]),
    });
  return createRow(l10n.t('Weather'), select);
};

const createTimeOfDay = (): HTMLDivElement | undefined => {
  const timeOfDay = state.map.timeOfDay;

  if (timeOfDay === undefined) {
    return undefined;
  }

  const select = element('select');

  for (let code = 1; code <= 4; code++) {
    const option = element('option', TIME_OF_DAY_NAMES[code]);

    option.value = String(code);
    option.selected = code === timeOfDay;
    select.append(option);
  }
  if (![1, 2, 3, 4].includes(timeOfDay)) {
    select.prepend(element('option', l10n.t('unknown ({0})', timeOfDay)));
  }
  select.disabled = state.readOnly;
  select.onchange = () =>
    sendEdit({
      kind: 'timeOfDay',
      value: Number(select.value),
      label: l10n.t('Set time of day to {0}', TIME_OF_DAY_NAMES[Number(select.value)]),
    });
  return createRow(l10n.t('Time of day'), select);
};

const createCameraField = ([key, label]: readonly [string, string]): HTMLDivElement => {
  const input = element('input');
  const value = readWorld(key);

  input.value = value?.type === 'real' || value?.type === 'int' ? String(Math.round(value.value * 1000) / 1000) : '';
  input.placeholder = l10n.t('not set');
  input.title = key;
  input.disabled = state.readOnly;
  input.onchange = () => {
    const number = readNumber(input.value.trim());

    if (!input.value.trim() || !Number.isFinite(number)) {
      input.classList.add('invalid');
      return;
    }
    input.classList.remove('invalid');
    sendEdit({
      kind: 'property',
      owner: 'world',
      key,
      value: value?.type === 'int' ? { type: 'int', value: Math.round(number) } : { type: 'real', value: number },
      label: l10n.t('Set {0} to {1}', label.toLowerCase(), number),
    });
  };
  return createRow(label, input);
};

const createPreview = (): HTMLDivElement => {
  const button = element('button', l10n.t('Save preview'), 'field-button');
  const cell = element('div', undefined, 'field-row');

  button.type = 'button';
  button.disabled = state.readOnly || !strings || !state.heights;
  button.title = l10n.t('Draws the map\'s water and cliffs, 128 by 128 as the shipped previews are, into {0} beside the map', strings?.previewName ?? '<name>_art.tga');
  button.onclick = () => vscode.postMessage({ kind: 'savePreview' });
  cell.append(button, element('span', strings?.previewName ?? '', 'muted'));
  return createRow(l10n.t('Preview'), cell);
};

export const createSettingsSection = (): HTMLDetailsElement => {
  const section = element('details');
  const camera = element('h3', l10n.t('Camera'));

  section.append(element('summary', l10n.t('Map settings')), ...createStrings(), createWeather());
  const timeOfDay = createTimeOfDay();

  if (timeOfDay) {
    section.append(timeOfDay);
  }
  section.append(camera, ...CAMERA_FIELDS.map(createCameraField), createPreview());
  return section;
};
