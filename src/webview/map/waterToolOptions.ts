import { DEFAULT_WAVE } from '../../formats/map/mapWaterEdit';
import type { MapStandingWave, MapWaveSettings } from '../../formats/map/mapWater';
import { element } from '../shared/element';
import { DEFAULT_RIVER_WIDTH } from './waterEdits';
import { l10n } from '../../core/l10n';

export type WaterSubTool = 'lake' | 'river' | 'waves';

export const WATER_SUB_TOOLS: readonly { id: WaterSubTool; label: string }[] = [
  { id: 'lake', label: l10n.t('Lake') },
  { id: 'river', label: l10n.t('River') },
  { id: 'waves', label: l10n.t('Shore waves') },
];

const WAVE_FIELDS: readonly { key: keyof MapWaveSettings; label: string; title: string; max: number }[] = [
  { key: 'finalWidth', label: l10n.t('Size'), title: l10n.t('Width along the shore a wave grows to, world units'), max: 1000 },
  { key: 'initialVelocity', label: l10n.t('Speed'), title: l10n.t('Speed a wave comes in at, four world units a second for each'), max: 1000 },
  { key: 'timeToFade', label: l10n.t('Fade'), title: l10n.t('Milliseconds a wave takes to fade once it turns back'), max: 60000 },
  { key: 'distanceFromShore', label: l10n.t('From shore'), title: l10n.t('How far out to sea a wave starts (distanceFromShore), world units'), max: 2000 },
];

export interface WaterToolValues {
  subTool: WaterSubTool;
  height: number | undefined;
  isPicking: boolean;
  riverWidth: number;
  wave: { waveTexture: string; settings: Partial<MapWaveSettings>; enablePcaWave: boolean };
}

export interface WaterToolOptions {
  readonly element: HTMLElement;
  readonly values: WaterToolValues;
  refresh(): void;
  takeWaveDefaults(first: MapStandingWave | undefined): void;
}

const createNumber = (label: string, title: string, min: number, max: number, read: () => number | undefined, write: (value: number | undefined) => void, placeholder = '') => {
  const wrapper = element('label', undefined, 'tool-option');
  const input = element('input');

  input.type = 'number';
  input.min = String(min);
  input.max = String(max);
  input.step = '1';
  input.title = title;
  input.placeholder = placeholder;
  input.setAttribute('aria-label', label);
  input.onchange = () => {
    const value = Math.round(Number(input.value));

    write(input.value.trim() === '' || !Number.isFinite(value) ? undefined : Math.min(Math.max(value, min), max));
    input.value = read() === undefined ? '' : String(read());
  };
  wrapper.append(`${label} `, input);
  return { wrapper, show: () => (input.value = read() === undefined ? '' : String(read())) };
};

export const createWaterToolOptions = (onChange: () => void): WaterToolOptions => {
  const values: WaterToolValues = {
    subTool: 'lake',
    height: undefined,
    isPicking: false,
    riverWidth: DEFAULT_RIVER_WIDTH,
    wave: { waveTexture: DEFAULT_WAVE.waveTexture, settings: { ...DEFAULT_WAVE.settings }, enablePcaWave: false },
  };
  const root = element('span', undefined, 'tool-option-group');
  const changed = (write: () => void) => {
    write();
    show();
    onChange();
  };
  const subToolLabel = element('label', undefined, 'tool-option');
  const subTool = element('select');

  subTool.append(...WATER_SUB_TOOLS.map(({ id, label }) => Object.assign(element('option', label), { value: id })));
  subTool.title = l10n.t('What a click draws · 4 cycles');
  subTool.setAttribute('aria-label', l10n.t('Water'));
  subTool.onchange = () => changed(() => (values.subTool = subTool.value as WaterSubTool));
  subToolLabel.append(l10n.t('Water '), subTool);

  const height = createNumber(l10n.t('Height'), l10n.t('The surface height a new lake or river takes · empty takes the ground\'s under its first point'), 0, 65535, () => values.height, (value) =>
    changed(() => (values.height = value)), 'ground',
  );
  const pick = element('button', l10n.t('Pick · I'), 'tool-toggle');

  pick.type = 'button';
  pick.title = l10n.t('The next click picks the height from the ground under it (I)');
  pick.onclick = () => changed(() => (values.isPicking = !values.isPicking));

  const width = createNumber(l10n.t('Width'), l10n.t('The width a new river\'s cross-sections take, world units'), 2, 2000, () => values.riverWidth, (value) =>
    changed(() => (values.riverWidth = value ?? DEFAULT_RIVER_WIDTH)),
  );
  const textureLabel = element('label', undefined, 'tool-option');
  const texture = element('input');

  texture.type = 'text';
  texture.size = 9;
  texture.title = l10n.t('The wave sprite\'s texture');
  texture.setAttribute('aria-label', l10n.t('Wave texture'));
  texture.onchange = () => changed(() => (values.wave.waveTexture = texture.value.trim() || DEFAULT_WAVE.waveTexture));
  textureLabel.append(l10n.t('Texture '), texture);

  const waveFields = WAVE_FIELDS.map(({ key, label, title, max }) =>
    createNumber(label, title, 0, max, () => values.wave.settings[key], (value) =>
      changed(() => (values.wave.settings[key] = value ?? DEFAULT_WAVE.settings[key])),
    ),
  );
  const pca = element('button', l10n.t('PCA wave'), 'tool-toggle');

  pca.type = 'button';
  pca.title = l10n.t('The line gates the 3D waves of a PCA water body instead of rolling sprite waves (enablePcaWave)');
  pca.onclick = () => changed(() => (values.wave.enablePcaWave = !values.wave.enablePcaWave));

  const show = () => {
    subTool.value = values.subTool;
    [height, width, ...waveFields].forEach((control) => control.show());
    texture.value = values.wave.waveTexture;
    pick.setAttribute('aria-pressed', String(values.isPicking));
    pca.setAttribute('aria-pressed', String(values.wave.enablePcaWave));
    height.wrapper.hidden = pick.hidden = values.subTool === 'waves';
    width.wrapper.hidden = values.subTool !== 'river';
    [textureLabel, pca, ...waveFields.map((field) => field.wrapper)].forEach((control) => (control.hidden = values.subTool !== 'waves'));
  };

  root.append(subToolLabel, height.wrapper, pick, width.wrapper, textureLabel, ...waveFields.map((field) => field.wrapper), pca);
  show();
  return {
    element: root,
    values,
    refresh: show,
    takeWaveDefaults(first) {
      const source = first ?? DEFAULT_WAVE;

      values.wave = { waveTexture: source.waveTexture || DEFAULT_WAVE.waveTexture, settings: { ...source.settings }, enablePcaWave: source.pcaWave === 1 };
      show();
    },
  };
};
