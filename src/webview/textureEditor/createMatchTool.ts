import { l10n } from '../../core/l10n';
import type { RgbaImage } from '../../formats/texture/textureTools';
import { measureColours, poolColourStats } from '../../game/textureEditing/measureColours';
import type { ColourStats } from '../../game/textureEditing/measureColours';
import { element } from '../shared/element';
import { createSlider } from './createSlider';
import type { ReferenceTexture } from './protocol';
import type { TextureTool, ToolHost } from './textureTool';

export interface MatchTool extends TextureTool {
  addReference(reference: ReferenceTexture): void;
  getBlendPartner(): ReferenceTexture | undefined;
}

const THUMBNAIL_SIDE = 32;

const createThumbnail = (image: RgbaImage): HTMLCanvasElement => {
  const full = document.createElement('canvas');
  const small = document.createElement('canvas');
  const data = new ImageData(image.width, image.height);

  for (let at = 0; at < image.pixels.length; at += 4) {
    data.data.set(image.pixels.subarray(at, at + 3), at);
    data.data[at + 3] = 255;
  }
  full.width = image.width;
  full.height = image.height;
  full.getContext('2d')!.putImageData(data, 0, 0);
  small.width = small.height = THUMBNAIL_SIDE;
  small.className = 'thumbnail';
  small.getContext('2d')!.drawImage(full, 0, 0, THUMBNAIL_SIDE, THUMBNAIL_SIDE);
  return small;
};

export const createMatchTool = (host: ToolHost, onAddReference: () => void, onBlendPartnerChange: () => void): MatchTool => {
  const root = element('section', undefined, 'tool');
  const list = element('div', undefined, 'references');
  const empty = element('p', l10n.t('No reference textures yet. Add the textures this one should sit beside, such as the terrain textures it blends with on a map.'), 'hint');
  const add = element('button', l10n.t('Add Reference…'));
  const strength = createSlider(l10n.t('Strength'), { min: 0, max: 1, step: 0.01, value: 1, format: (value) => `${Math.round(value * 100)}%`, onInput: host.onChange });
  const parts = {
    brightness: element('input'),
    contrast: element('input'),
    colour: element('input'),
  };
  const references: { reference: ReferenceTexture; stats: ColourStats; row: HTMLElement; partner: HTMLInputElement }[] = [];
  let pooled: ColourStats | undefined;

  const refresh = () => {
    pooled = poolColourStats(references.map(({ stats }) => stats));
    empty.hidden = references.length > 0;
    if (references.length && !references.some(({ partner }) => partner.checked)) {
      references[0].partner.checked = true;
    }
  };

  add.type = 'button';
  add.onclick = onAddReference;
  for (const [key, label] of [
    ['brightness', l10n.t('Brightness')],
    ['contrast', l10n.t('Contrast')],
    ['colour', l10n.t('Colour')],
  ] as const) {
    const field = element('label', undefined, 'check');

    parts[key].type = 'checkbox';
    parts[key].checked = key !== 'colour';
    parts[key].onchange = host.onChange;
    field.append(parts[key], element('span', label));
    root.append(field);
  }
  const checks = [...root.children];

  root.replaceChildren(
    element('p', l10n.t('Brings the texture’s brightness, contrast and colour towards those of the reference textures together, measured in a space where equal steps look equal. The Blend view shows it meeting the reference picked below.'), 'hint'),
    list,
    empty,
    add,
    element('h3', l10n.t('Match')),
    ...checks,
    strength.element,
  );
  return {
    id: 'match',
    title: l10n.t('Match'),
    element: root,
    getOperation: () =>
      pooled && strength.value > 0 && (parts.brightness.checked || parts.contrast.checked || parts.colour.checked)
        ? {
            kind: 'matchColours',
            reference: pooled,
            parts: { brightness: parts.brightness.checked, contrast: parts.contrast.checked, colour: parts.colour.checked },
            strength: strength.value,
          }
        : undefined,
    reset: () => {},
    setImage: () => {},
    addReference: (reference) => {
      const row = element('div', undefined, 'reference');
      const partner = element('input');
      const remove = element('button', '×');
      const entry = { reference, stats: measureColours(reference.image), row, partner };

      partner.type = 'radio';
      partner.name = 'blendPartner';
      partner.title = l10n.t('Show this texture in the Blend view');
      partner.onchange = onBlendPartnerChange;
      remove.type = 'button';
      remove.title = l10n.t('Remove {0}', reference.name);
      remove.onclick = () => {
        references.splice(references.indexOf(entry), 1);
        row.remove();
        refresh();
        onBlendPartnerChange();
        host.onChange();
      };
      row.append(partner, createThumbnail(reference.image), element('span', `${reference.name} · ${reference.image.width}×${reference.image.height}`, 'name'), remove);
      list.append(row);
      references.push(entry);
      refresh();
      onBlendPartnerChange();
      host.onChange();
    },
    getBlendPartner: () => references.find(({ partner }) => partner.checked)?.reference,
  };
};
