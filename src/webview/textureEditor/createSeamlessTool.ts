import { l10n } from '../../core/l10n';
import type { TextureOperation } from '../../game/textureEditing/runTextureOperation';
import { element } from '../shared/element';
import { createSlider } from './createSlider';
import type { TextureTool, ToolHost } from './textureTool';

type SeamMethod = 'both' | 'smooth' | 'quilt' | 'crossFade' | 'mirror';

export const createSeamlessTool = (host: ToolHost): TextureTool => {
  const root = element('section', undefined, 'tool');
  const method = element('select');
  const methods: [SeamMethod, string, string][] = [
    ['both', l10n.t('Make seamless'), l10n.t('Evens out the colour across the seams, then covers what is still cut with strips of the texture joined where they match best')],
    ['smooth', l10n.t('Even out seam colour'), l10n.t('Spreads the brightness and colour steps across the seams gently over the whole texture; shapes cut by an edge stay cut')],
    ['quilt', l10n.t('Patch seams'), l10n.t('Covers each seam with a strip of the texture, cut along the path where it matches best')],
    ['crossFade', l10n.t('Cross-fade edges'), l10n.t('Fades each edge band into the texture wrapped by half; quick, but the band can show the texture doubled')],
    ['mirror', l10n.t('Mirror edges'), l10n.t('Fades each edge band into its reflection across the seam')],
  ];
  const width = createSlider(l10n.t('Width'), { min: 2, max: 64, step: 1, value: 16, format: (value) => l10n.t('{0} px', value), onInput: host.onChange });
  const about = element('p', undefined, 'hint');
  const wrap = element('button', l10n.t('Wrap by Half'));
  let isSized = false;

  for (const [value, label] of methods) {
    const option = element('option', label);

    option.value = value;
    method.append(option);
  }
  const describe = () => {
    about.textContent = methods.find(([value]) => value === method.value)?.[2] ?? '';
  };

  method.onchange = () => {
    describe();
    host.onChange();
  };
  wrap.type = 'button';
  wrap.title = l10n.t('Moves the texture by half its size, so the seams lie in its middle, as an undo step of its own');
  wrap.onclick = () => host.applyNow({ kind: 'offsetByHalf' });
  describe();
  root.append(element('label', undefined, 'field'), about, width.element, element('div', undefined, 'tool-actions'));
  root.firstElementChild!.append(element('span', l10n.t('Method')), method);
  root.lastElementChild!.append(wrap);
  return {
    id: 'seamless',
    title: l10n.t('Seamless'),
    element: root,
    getOperation: (): TextureOperation => {
      const value = method.value as SeamMethod;

      return value === 'crossFade' || value === 'mirror'
        ? { kind: 'blendEdges', mode: value, band: width.value }
        : { kind: 'makeSeamless', method: value, band: width.value };
    },
    reset: () => {},
    setImage: (image) => {
      const side = Math.min(image.width, image.height);

      width.input.max = String(Math.max(2, Math.floor(side / 2)));
      width.value = isSized ? Math.min(width.value, Number(width.input.max)) : Math.max(2, Math.round(side / 8));
      isSized = true;
    },
  };
};
