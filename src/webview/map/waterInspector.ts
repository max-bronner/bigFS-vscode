import type { WaterFields, WaterTarget } from '../../formats/map/mapWaterEdit';
import type { MapWaveSettings } from '../../formats/map/mapWater';
import { element } from '../shared/element';
import type { MapActions } from './actions';
import { commitWhenSettled } from './inspectorFields';
import { sendBatch } from './objectEdits';
import { state } from './state';
import { buildWaterDelete, buildWaterFieldsSet, formatWaterName, toWaterId, WATER_NOUNS, type WaterThing } from './waterEdits';
import { l10n } from '../../core/l10n';

type FieldControl =
  | { kind: 'text'; key: string; label: string; title?: string }
  | { kind: 'number'; key: string; label: string; title?: string; isWhole?: boolean; min?: number; max?: number }
  | { kind: 'flag'; key: string; label: string; title?: string }
  | { kind: 'colour'; key: string; label: string };

const FIELDS: Record<WaterTarget, readonly FieldControl[]> = {
  lake: [
    { kind: 'text', key: 'name', label: l10n.t('Name') },
    { kind: 'number', key: 'height', label: l10n.t('Height'), title: l10n.t('The surface height, world units'), isWhole: true, min: 0, max: 65535 },
    { kind: 'text', key: 'fxShader', label: l10n.t('Shader model'), title: l10n.t('The .w3d whose shader material holds the water\'s look') },
    { kind: 'text', key: 'bumpTexture', label: l10n.t('Bump texture') },
    { kind: 'text', key: 'skyTexture', label: l10n.t('Sky texture'), title: l10n.t('Mostly unused: the shader model\'s environment texture wins') },
    { kind: 'text', key: 'depthColors', label: l10n.t('Depth colours'), title: l10n.t('A terrain texture the water\'s colour is looked up in by depth') },
    { kind: 'number', key: 'uvScrollSpeed', label: l10n.t('Scroll speed'), title: l10n.t('How fast the surface texture scrolls') },
    { kind: 'flag', key: 'additiveBlend', label: l10n.t('Additive blend') },
  ],
  river: [
    { kind: 'text', key: 'name', label: l10n.t('Name') },
    { kind: 'number', key: 'height', label: l10n.t('Height'), title: l10n.t('The surface height, world units'), isWhole: true, min: 0, max: 65535 },
    { kind: 'text', key: 'riverTexture', label: l10n.t('Texture') },
    { kind: 'text', key: 'noiseTexture', label: l10n.t('Noise texture') },
    { kind: 'text', key: 'alphaEdgeTexture', label: l10n.t('Edge texture'), title: l10n.t('The alpha texture the banks fade by') },
    { kind: 'text', key: 'sparkleTexture', label: l10n.t('Sparkle texture') },
    { kind: 'colour', key: 'color', label: l10n.t('Colour') },
    { kind: 'number', key: 'alpha', label: l10n.t('Alpha'), title: l10n.t('Surface opacity, 0 to 1'), min: 0, max: 1 },
    { kind: 'number', key: 'uvScrollSpeed', label: l10n.t('Scroll speed'), title: l10n.t('How fast the flow texture scrolls') },
    { kind: 'flag', key: 'additiveBlend', label: l10n.t('Additive blend') },
    { kind: 'text', key: 'minimumWaterLod', label: l10n.t('Minimum detail'), title: l10n.t('The lowest water detail level the river is drawn at') },
  ],
  wave: [
    { kind: 'text', key: 'name', label: l10n.t('Name') },
    { kind: 'text', key: 'waveTexture', label: l10n.t('Texture'), title: l10n.t('The wave sprite\'s texture') },
    { kind: 'number', key: 'settings.finalWidth', label: l10n.t('Size'), title: l10n.t('Width along the shore a wave grows to, world units'), isWhole: true, min: 0 },
    { kind: 'number', key: 'settings.finalHeight', label: l10n.t('Depth'), title: l10n.t('Depth across the shore a wave brakes to a stop over, world units'), isWhole: true, min: 0 },
    { kind: 'number', key: 'settings.initialWidthFraction', label: l10n.t('Start width %'), isWhole: true, min: 0 },
    { kind: 'number', key: 'settings.initialHeightFraction', label: l10n.t('Start depth %'), isWhole: true, min: 0 },
    { kind: 'number', key: 'settings.initialVelocity', label: l10n.t('Speed'), title: l10n.t('Four world units a second for each'), isWhole: true, min: 0 },
    { kind: 'number', key: 'settings.timeToFade', label: l10n.t('Fade ms'), isWhole: true, min: 0 },
    { kind: 'number', key: 'settings.timeToCompress', label: l10n.t('Compress ms'), isWhole: true, min: 0 },
    { kind: 'number', key: 'settings.timeOffsetSecondWave', label: l10n.t('Second wave ms'), isWhole: true, min: 0 },
    { kind: 'number', key: 'settings.distanceFromShore', label: l10n.t('From shore'), title: l10n.t('How far out to sea a wave starts, world units'), isWhole: true, min: 0 },
    { kind: 'flag', key: 'pcaWave', label: l10n.t('PCA wave'), title: l10n.t('The line gates a PCA water body\'s 3D waves instead of rolling sprite waves') },
  ],
};

const toHex = (channels: readonly number[]) => `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;

const fromHex = (hex: string): [number, number, number] => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as [number, number, number];

const readField = (record: Record<string, unknown>, key: string): unknown =>
  key.startsWith('settings.') ? (record.settings as Record<string, unknown>)[key.slice(9)] : record[key];

const toFields = (target: WaterTarget, key: string, value: unknown): WaterFields<WaterTarget> =>
  key.startsWith('settings.')
    ? ({ settings: { [key.slice(9)]: value } as Partial<MapWaveSettings> } as WaterFields<'wave'>)
    : ({ [key]: target === 'wave' && key === 'pcaWave' ? (value ? 1 : 0) : value } as WaterFields<WaterTarget>);

const createControl = (field: FieldControl, value: unknown, commit: (value: unknown) => void): HTMLElement => {
  const label = element('label', undefined, 'field');
  let input: HTMLInputElement;

  if (field.kind === 'flag') {
    input = element('input');
    input.type = 'checkbox';
    input.checked = value === true || value === 1;
    input.onchange = () => commit(input.checked);
  } else if (field.kind === 'colour') {
    input = element('input');
    input.type = 'color';
    input.value = toHex(value as number[]);
    input.onchange = () => commit(fromHex(input.value));
  } else if (field.kind === 'number') {
    input = element('input');
    input.type = 'number';
    input.step = field.isWhole ? '1' : 'any';
    if (field.min !== undefined) {
      input.min = String(field.min);
    }
    if (field.max !== undefined) {
      input.max = String(field.max);
    }
    input.value = String(field.isWhole ? value : Number(Number(value).toPrecision(6)));
    commitWhenSettled(input, () => {
      const number = Number(input.value.replace(',', '.'));
      const isValid =
        input.value.trim() !== '' &&
        Number.isFinite(number) &&
        (!field.isWhole || Number.isInteger(number)) &&
        (field.min === undefined || number >= field.min) &&
        (field.max === undefined || number <= field.max);

      input.classList.toggle('invalid', !isValid);
      if (isValid) {
        commit(number);
      }
    });
  } else {
    input = element('input');
    input.type = 'text';
    input.value = String(value ?? '');
    input.onchange = () => commit(input.value.trim());
  }
  input.disabled = state.readOnly;
  if ('title' in field && field.title) {
    label.title = field.title;
  }
  input.setAttribute('aria-label', field.label);
  label.append(element('span', field.label), input);
  return label;
};

export const showWaterInspector = (container: HTMLElement, thing: WaterThing, actions: MapActions): void => {
  const { target, index } = thing;
  const record = (target === 'lake' ? state.terrain?.water[index] : target === 'river' ? state.terrain?.rivers[index] : state.terrain?.waves[index]) as
    | Record<string, unknown>
    | undefined;

  if (!record) {
    return;
  }

  const bar = element('div', undefined, 'toolbar');
  const goTo = element('button', l10n.t('Go to'));
  const remove = element('button', l10n.t('Delete'), 'edit-only');
  const count =
    target === 'river' ? l10n.t('{0} cross-sections', (record.lines as unknown[]).length) : l10n.t('{0} points', (record.points as unknown[]).length);

  goTo.onclick = () => actions.goTo(toWaterId(thing));
  remove.title = l10n.t('Shift+Delete in the Water tool');
  remove.onclick = () => {
    state.selection.delete(toWaterId(thing));
    sendBatch(buildWaterDelete(state.terrain, [thing]));
  };
  bar.append(goTo, remove);

  const fields = element('div', undefined, 'water-fields');

  for (const field of FIELDS[target]) {
    fields.append(
      createControl(field, readField(record, field.key), (value) => {
        if (field.key === 'name' && !value) {
          return;
        }
        sendBatch(buildWaterFieldsSet(state.terrain, thing, toFields(target, field.key, value)));
      }),
    );
  }
  container.append(
    element('h3', `${WATER_NOUNS[target][0].toUpperCase()}${WATER_NOUNS[target].slice(1)} ${formatWaterName(state.terrain, thing)}`),
    bar,
    fields,
    element('p', l10n.t('{0} · id {1}', count, String(record.id)), 'muted'),
  );
};
