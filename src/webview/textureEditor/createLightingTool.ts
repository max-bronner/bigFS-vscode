import { l10n } from '../../core/l10n';
import { element } from '../shared/element';
import { createSlider } from './createSlider';
import type { TextureTool, ToolHost } from './textureTool';

export const createLightingTool = (host: ToolHost): TextureTool => {
  const root = element('section', undefined, 'tool');
  const size = createSlider(l10n.t('Patch size'), { min: 2, max: 128, step: 1, value: 32, format: (value) => l10n.t('{0} px', value), onInput: host.onChange });
  const strength = createSlider(l10n.t('Strength'), { min: 0, max: 1, step: 0.01, value: 0.8, format: (value) => `${Math.round(value * 100)}%`, onInput: host.onChange });
  let isSized = false;

  root.append(
    element('p', l10n.t('Takes out light and dark patches larger than the patch size, and any gradient across the texture, keeping its detail and mean brightness, so it repeats without a pattern of patches. Smaller sizes take out more.'), 'hint'),
    size.element,
    strength.element,
  );
  return {
    id: 'lighting',
    title: l10n.t('Lighting'),
    element: root,
    getOperation: () => (strength.value > 0 ? { kind: 'evenOutLighting', radius: size.value, strength: strength.value } : undefined),
    reset: () => {},
    setImage: (image) => {
      const side = Math.min(image.width, image.height);

      size.input.max = String(Math.max(2, Math.floor(side / 2)));
      if (!isSized) {
        size.value = Math.max(2, Math.round(side / 16));
        isSized = true;
      }
    },
  };
};
