import { DEFAULT_SCATTER_OPTIONS, SCATTER_BOUNDS } from '../../game/mapbrush/mapBrush';
import type { ScatterOptions, MapBrush } from '../../game/mapbrush/mapBrush';
import { element } from '../shared/element';
import { DEFAULT_BRUSH } from './brush/brushCore';
import type { BrushSettings } from './brush/brushCore';
import { l10n } from '../../core/l10n';

export interface ScatterToolValues {
  mapBrush: MapBrush | undefined;
  isEraseAll: boolean;
  readonly brush: BrushSettings;
}

export interface ScatterToolOptions {
  readonly element: HTMLElement;
  readonly values: ScatterToolValues;
  getOptions(): ScatterOptions;
  setBrushes(brushes: readonly MapBrush[], armed: string | undefined): void;
  refresh(): void;
  commit(): void;
  showCount(text: string): void;
}

const createNumberField = (label: string, title: string, bounds: { min: number; max: number }, step: number, read: () => number, write: (value: number) => void, suffix = '') => {
  const wrapper = element('label', undefined, 'tool-option');
  const input = element('input');

  input.type = 'number';
  input.min = String(bounds.min);
  input.max = String(bounds.max);
  input.step = String(step);
  input.title = title;
  input.setAttribute('aria-label', label);
  input.onchange = () => {
    const value = Number(input.value);

    if (Number.isFinite(value)) {
      write(Math.min(Math.max(value, bounds.min), bounds.max));
    }
    input.value = String(read());
  };
  wrapper.append(`${label} `, input, ...(suffix ? [suffix] : []));
  return { wrapper, show: () => (input.value = String(read())) };
};

export const createScatterToolOptions = (
  onChange: (mapBrush: MapBrush | undefined) => void,
  onPick: (name: string | undefined) => void,
  onCount: (text: string) => void,
): ScatterToolOptions => {
  const fallback: ScatterOptions = { ...DEFAULT_SCATTER_OPTIONS };
  const values: ScatterToolValues = {
    mapBrush: undefined,
    isEraseAll: false,
    brush: { ...DEFAULT_BRUSH, size: fallback.size / 10, falloff: 'smooth', strength: 1 },
  };
  const getOptions = () => values.mapBrush?.options ?? fallback;
  const root = element('span', undefined, 'tool-option-group');
  const changed = (write: (options: ScatterOptions) => void) => {
    write(getOptions());
    values.brush.size = getOptions().size / 10;
    values.brush.softEdge = getOptions().edgeFalloff / 100;
    show();
    onChange(values.mapBrush);
  };
  const brushWrapper = element('label', undefined, 'tool-option');
  const brushSelect = element('select');

  brushSelect.title = l10n.t('The map brush a stroke lays · Map brushes in the Map tab');
  brushSelect.setAttribute('aria-label', l10n.t('Map brush'));
  brushSelect.onchange = () => onPick(brushSelect.value || undefined);
  brushWrapper.append(l10n.t('Map brush '), brushSelect);

  const size = createNumberField(l10n.t('Size'), l10n.t('Brush radius in world units · [ ] or Alt+wheel'), SCATTER_BOUNDS.size, 5, () => getOptions().size, (value) =>
    changed((options) => (options.size = Math.round(value))),
  );
  const density = createNumberField(l10n.t('Density'), l10n.t('Objects per 100 × 100 units at the brush middle'), SCATTER_BOUNDS.density, 0.5, () => getOptions().density, (value) =>
    changed((options) => (options.density = Math.round(value * 10) / 10)),
  );
  const spacing = createNumberField(l10n.t('Spacing'), l10n.t('Least distance between two objects, world units; a known model widens it'), SCATTER_BOUNDS.spacing, 1, () => getOptions().spacing, (value) =>
    changed((options) => (options.spacing = Math.round(value))),
  );
  const eraseAll = element('button', l10n.t('Erase all'), 'tool-toggle');

  eraseAll.type = 'button';
  eraseAll.title = l10n.t('Shift+drag erases every object under the brush, not only the map brush\'s templates');
  eraseAll.onclick = () => {
    values.isEraseAll = !values.isEraseAll;
    show();
  };

  const show = () => {
    [size, density, spacing].forEach((control) => control.show());
    brushSelect.value = values.mapBrush?.name ?? '';
    eraseAll.setAttribute('aria-pressed', String(values.isEraseAll));
  };

  root.append(brushWrapper, size.wrapper, density.wrapper, spacing.wrapper, eraseAll);
  show();
  return {
    element: root,
    values,
    getOptions,
    setBrushes(brushes, armed) {
      brushSelect.replaceChildren(
        Object.assign(element('option', brushes.length ? l10n.t('Pick a map brush') : l10n.t('No map brushes yet')), { value: '' }),
        ...brushes.map((mapBrush) => Object.assign(element('option', mapBrush.name), { value: mapBrush.name })),
      );
      values.mapBrush = brushes.find((mapBrush) => mapBrush.name === armed);
      values.brush.size = getOptions().size / 10;
      values.brush.softEdge = getOptions().edgeFalloff / 100;
      show();
    },
    refresh: show,
    commit: () => onChange(values.mapBrush),
    showCount: onCount,
  };
};
