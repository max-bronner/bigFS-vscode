import { l10n } from '../../core/l10n';
import { element } from '../shared/element';
import type { TextureTool, ToolHost } from './textureTool';

const SIDES = [16, 32, 64, 128, 256, 512, 1024, 2048, 4096];

const getNearestSide = (side: number): number =>
  SIDES.reduce((best, each) => (Math.abs(Math.log2(each / side)) < Math.abs(Math.log2(best / side)) ? each : best));

export const createSizeTool = (host: ToolHost): TextureTool => {
  const root = element('section', undefined, 'tool');
  const width = element('select');
  const height = element('select');
  const note = element('p', undefined, 'hint');
  let current = { width: 0, height: 0 };

  for (const select of [width, height]) {
    for (const side of SIDES) {
      const option = element('option', String(side));

      option.value = String(side);
      select.append(option);
    }
    select.onchange = host.onChange;
  }
  root.append(
    element('p', l10n.t('Resizes the texture to power-of-two sides, which a DDS needs for the game to load it. The resampling reads round the edges, so a seamless texture stays seamless.'), 'hint'),
    element('label', undefined, 'field'),
    element('label', undefined, 'field'),
    note,
  );
  root.children[1].append(element('span', l10n.t('Width')), width);
  root.children[2].append(element('span', l10n.t('Height')), height);
  return {
    id: 'size',
    title: l10n.t('Size'),
    element: root,
    getOperation: () => {
      const size = { width: Number(width.value), height: Number(height.value) };

      return size.width === current.width && size.height === current.height ? undefined : { kind: 'resize', ...size };
    },
    reset: () => {},
    setImage: (image) => {
      current = { width: image.width, height: image.height };
      width.value = String(getNearestSide(image.width));
      height.value = String(getNearestSide(image.height));
      note.textContent = l10n.t('Now {0}×{1}.', image.width, image.height);
    },
  };
};
