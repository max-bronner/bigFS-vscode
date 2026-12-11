import { l10n } from '../../core/l10n';
import { NEUTRAL_ADJUSTMENTS } from '../../game/textureEditing/adjustImage';
import type { ImageAdjustments } from '../../game/textureEditing/adjustImage';
import { element } from '../shared/element';
import { createSlider } from './createSlider';
import type { Slider } from './createSlider';
import type { TextureTool, ToolHost } from './textureTool';

const formatPercent = (value: number) => `${value > 0 ? '+' : ''}${Math.round(value * 100)}%`;

export const createAdjustTool = (host: ToolHost): TextureTool => {
  const root = element('section', undefined, 'tool');
  const sliders: Record<keyof ImageAdjustments, Slider> = {
    brightness: createSlider(l10n.t('Brightness'), { min: -1, max: 1, step: 0.01, value: 0, format: formatPercent, onInput: host.onChange }),
    contrast: createSlider(l10n.t('Contrast'), { min: -1, max: 0.95, step: 0.01, value: 0, format: formatPercent, onInput: host.onChange }),
    saturation: createSlider(l10n.t('Saturation'), { min: -1, max: 1, step: 0.01, value: 0, format: formatPercent, onInput: host.onChange }),
    hue: createSlider(l10n.t('Hue'), { min: -180, max: 180, step: 1, value: 0, format: (value) => `${value}°`, onInput: host.onChange }),
    inputBlack: createSlider(l10n.t('Input black'), { min: 0, max: 254, step: 1, value: 0, onInput: host.onChange }),
    inputWhite: createSlider(l10n.t('Input white'), { min: 1, max: 255, step: 1, value: 255, onInput: host.onChange }),
    gamma: createSlider(l10n.t('Midtones'), { min: 0.2, max: 5, step: 0.05, value: 1, format: (value) => value.toFixed(2), onInput: host.onChange }),
    outputBlack: createSlider(l10n.t('Output black'), { min: 0, max: 255, step: 1, value: 0, onInput: host.onChange }),
    outputWhite: createSlider(l10n.t('Output white'), { min: 0, max: 255, step: 1, value: 255, onInput: host.onChange }),
  };
  const keys = Object.keys(sliders) as (keyof ImageAdjustments)[];

  root.append(
    ...keys.slice(0, 4).map((key) => sliders[key].element),
    element('h3', l10n.t('Levels')),
    ...keys.slice(4).map((key) => sliders[key].element),
  );
  return {
    id: 'adjust',
    title: l10n.t('Adjust'),
    element: root,
    getOperation: () => {
      const adjustments = Object.fromEntries(keys.map((key) => [key, sliders[key].value])) as unknown as ImageAdjustments;

      return keys.every((key) => adjustments[key] === NEUTRAL_ADJUSTMENTS[key]) ? undefined : { kind: 'adjust', adjustments };
    },
    reset: () => {
      for (const key of keys) {
        sliders[key].value = NEUTRAL_ADJUSTMENTS[key];
      }
    },
    setImage: () => {},
  };
};
