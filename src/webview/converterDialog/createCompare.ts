import type { DialogImage } from '../../core/converterDialog';
import { l10n } from '../../core/l10n';
import { element } from '../shared/element';

const FIT_WIDTH = 640;

const drawImage = ({ width, height, pixels }: DialogImage, className: string): HTMLCanvasElement => {
  const canvas = element('canvas', undefined, className);

  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
  return canvas;
};

export const createCompare = (name: string, before: DialogImage, after: DialogImage): HTMLElement => {
  const section = element('section', undefined, 'compare');
  const box = element('div', undefined, 'compare-box');
  const view = element('div', undefined, 'compare-view');
  const beforeCanvas = drawImage(before, 'before');
  const line = element('div', undefined, 'compare-line');
  const slider = element('input');
  const zoom = element('select');
  const controls = element('div', undefined, 'compare-controls');

  slider.type = 'range';
  slider.min = '0';
  slider.max = '100';
  slider.value = '50';
  slider.title = l10n.t('Drag to wipe between before and after');
  for (const [value, label] of [
    ['fit', l10n.t('Fit')],
    ['1', '100%'],
    ['2', '200%'],
  ]) {
    const option = element('option', label);

    option.value = value;
    zoom.append(option);
  }

  const wipe = () => {
    beforeCanvas.style.clipPath = `inset(0 ${100 - Number(slider.value)}% 0 0)`;
    line.style.left = `${slider.value}%`;
  };
  const layOut = () => {
    const scale = zoom.value === 'fit' ? Math.min(4, FIT_WIDTH / after.width) : Number(zoom.value);

    view.style.width = `${after.width * scale}px`;
    view.style.height = `${after.height * scale}px`;
  };

  slider.oninput = wipe;
  zoom.onchange = layOut;
  view.append(drawImage(after, 'after'), beforeCanvas, line);
  box.append(view);
  controls.append(
    element('span', l10n.t('Before {0}×{1}', before.width, before.height), 'label'),
    slider,
    element('span', l10n.t('After {0}×{1}', after.width, after.height), 'label'),
    zoom,
  );
  section.append(element('h3', l10n.t('Before and after: {0}', name)), box, controls);
  wipe();
  layOut();
  return section;
};
