import { element } from '../shared/element';
import { BRUSH_SIZES, BRUSH_STRENGTHS, DEFAULT_BRUSH } from './brush/brushCore';
import type { BrushSettings } from './brush/brushCore';
import { FLAMMABILITY_VALUES, PASSABILITY_MODES } from './brush/passabilityPaint';
import type { PassabilityMode } from './brush/passabilityPaint';
import { TEXTURE_EDGES } from './brush/texturePaint';
import type { TextureEdge } from './brush/texturePaint';
import type { AutoPaintPopover } from './autoPaintPopover';
import type { TexturePicker } from './texturePicker';
import { l10n } from '../../core/l10n';

export type TerrainSubTool = 'raise' | 'lower' | 'flatten' | 'smooth' | 'noise' | 'ramp' | 'passability' | 'texture';

export const TERRAIN_SUB_TOOLS: readonly { id: TerrainSubTool; label: string }[] = [
  { id: 'raise', label: l10n.t('Raise') },
  { id: 'lower', label: l10n.t('Lower') },
  { id: 'flatten', label: l10n.t('Flatten') },
  { id: 'smooth', label: l10n.t('Smooth') },
  { id: 'noise', label: l10n.t('Noise') },
  { id: 'ramp', label: l10n.t('Ramp') },
  { id: 'passability', label: l10n.t('Passability') },
  { id: 'texture', label: l10n.t('Texture') },
];

export interface TerrainToolValues {
  subTool: TerrainSubTool;
  brush: BrushSettings;
  isClampedToBuildable: boolean;
  flattenHeight: number | undefined;
  noiseScale: number;
  noiseSeed: number;
  mode: PassabilityMode;
  flammability: number;
  textureClass: number | undefined;
  textureEdge: TextureEdge;
}

export interface TerrainToolOptions {
  readonly element: HTMLElement;
  readonly values: TerrainToolValues;
  refresh(): void;
  setOverlay(isOn: boolean): void;
}

const NOISE_SCALES = { min: 2, max: 64 } as const;

const createNumber = (label: string, title: string, min: number, max: number, read: () => number, write: (value: number) => void, suffix = '') => {
  const wrapper = element('label', undefined, 'tool-option');
  const input = element('input');

  input.type = 'number';
  input.min = String(min);
  input.max = String(max);
  input.step = '1';
  input.title = title;
  input.setAttribute('aria-label', label);
  input.onchange = () => {
    const value = Math.round(Number(input.value));

    if (Number.isFinite(value)) {
      write(Math.min(Math.max(value, min), max));
    }
    input.value = String(read());
  };
  wrapper.append(`${label} `, input, ...(suffix ? [suffix] : []));
  return { wrapper, show: () => (input.value = String(read())) };
};

const createSelect = <T extends string | number>(
  label: string,
  title: string,
  choices: readonly { value: T; label: string }[],
  read: () => T,
  write: (value: T) => void,
) => {
  const wrapper = element('label', undefined, 'tool-option');
  const select = element('select');

  select.append(...choices.map((choice) => Object.assign(element('option', choice.label), { value: String(choice.value) })));
  select.title = title;
  select.setAttribute('aria-label', label);
  select.onchange = () => {
    const chosen = choices.find((choice) => String(choice.value) === select.value);

    if (chosen) {
      write(chosen.value);
    }
  };
  wrapper.append(`${label} `, select);
  return { wrapper, show: () => (select.value = String(read())) };
};

export const createTerrainToolOptions = (
  onChange: () => void,
  onOverlay: () => void,
  texturePicker?: Pick<TexturePicker, 'element' | 'refresh' | 'close'>,
  autoPaint?: Pick<AutoPaintPopover, 'element' | 'refresh' | 'close'>,
): TerrainToolOptions => {
  const values: TerrainToolValues = {
    subTool: 'raise',
    brush: { ...DEFAULT_BRUSH },
    isClampedToBuildable: false,
    flattenHeight: undefined,
    noiseScale: 8,
    noiseSeed: Math.floor(Math.random() * 100000),
    mode: 'impassable',
    flammability: 2,
    textureClass: undefined,
    textureEdge: 'soft',
  };
  const root = element('span', undefined, 'tool-option-group');
  const changed = (write: () => void) => {
    write();
    show();
    onChange();
  };
  const subTool = createSelect(l10n.t('Terrain'), l10n.t('What a stroke does'), TERRAIN_SUB_TOOLS.map(({ id, label }) => ({ value: id, label })), () => values.subTool, (value) =>
    changed(() => (values.subTool = value)),
  );
  const size = createNumber(l10n.t('Size'), l10n.t('Brush radius in cells · [ ] or Alt+wheel'), BRUSH_SIZES.min, BRUSH_SIZES.max, () => values.brush.size, (value) =>
    changed(() => (values.brush.size = value)),
  );
  const strength = createNumber(
    l10n.t('Strength'),
    l10n.t('How much a dab does · Shift+[ ]'),
    BRUSH_STRENGTHS.min,
    BRUSH_STRENGTHS.max,
    () => Math.round(values.brush.strength * 100),
    (value) => changed(() => (values.brush.strength = value / 100)),
    '%',
  );
  const softEdge = createNumber(
    l10n.t('Soft'),
    l10n.t('The share of the radius the brush fades over toward its rim'),
    0,
    100,
    () => Math.round(values.brush.softEdge * 100),
    (value) => changed(() => (values.brush.softEdge = value / 100)),
    '%',
  );
  const flattenHeight = element('span', undefined, 'tool-option');
  const clamp = element('button', l10n.t('Clamp to buildable'), 'tool-toggle');

  flattenHeight.title = l10n.t('The height Flatten flattens to · I picks it under the pointer');
  clamp.type = 'button';
  clamp.title = l10n.t('Keeps the ground under the brush within the height a building allows (AllowedHeightVariationForBuilding)');
  clamp.onclick = () => changed(() => (values.isClampedToBuildable = !values.isClampedToBuildable));

  const noiseScale = createNumber(l10n.t('Scale'), l10n.t('Cells between the noise\'s hills'), NOISE_SCALES.min, NOISE_SCALES.max, () => values.noiseScale, (value) =>
    changed(() => (values.noiseScale = value)),
  );
  const noiseSeed = createNumber(l10n.t('Seed'), l10n.t('The noise\'s seed: the same seed lays the same noise'), 0, 999999, () => values.noiseSeed, (value) =>
    changed(() => (values.noiseSeed = value)),
  );
  const mode = createSelect(l10n.t('Paint'), l10n.t('The passability a stroke paints · Shift clears it'), PASSABILITY_MODES.map(({ mode: id, label }) => ({ value: id, label })), () => values.mode, (value) =>
    changed(() => (values.mode = value)),
  );
  const flammability = createSelect(l10n.t('Value'), l10n.t('The flammability a stroke paints'), FLAMMABILITY_VALUES, () => values.flammability, (value) =>
    changed(() => (values.flammability = value)),
  );
  const edge = createSelect(
    l10n.t('Edge'),
    l10n.t('How a stroke meets the texture around it: Hard, Soft blends as WorldBuilder makes them, Noise dithers the rim then blends'),
    TEXTURE_EDGES,
    () => values.textureEdge,
    (value) => changed(() => (values.textureEdge = value)),
  );
  const overlay = element('button', l10n.t('Overlay · K'), 'tool-toggle');

  overlay.type = 'button';
  overlay.title = l10n.t('Cliffs hatched red and ground a 40×40 building cannot stand on in orange (K)');
  overlay.setAttribute('aria-pressed', 'false');
  overlay.onclick = () => onOverlay();

  const show = () => {
    [subTool, size, strength, softEdge, noiseScale, noiseSeed, mode, flammability, edge].forEach((control) => control.show());

    const isPaint = values.subTool === 'passability' || values.subTool === 'texture';
    const isSculpt = !isPaint;
    const isNoiseEdge = values.subTool === 'texture' && values.textureEdge === 'noise';

    strength.wrapper.hidden = !isSculpt || values.subTool === 'ramp';
    softEdge.wrapper.hidden = !isSculpt && !isNoiseEdge;
    edge.wrapper.hidden = values.subTool !== 'texture';
    flattenHeight.hidden = values.subTool !== 'flatten';
    flattenHeight.textContent = l10n.t('Height {0}', values.flattenHeight === undefined ? l10n.t('of start') : values.flattenHeight.toFixed(1));
    clamp.hidden = values.subTool !== 'flatten';
    clamp.setAttribute('aria-pressed', String(values.isClampedToBuildable));
    noiseScale.wrapper.hidden = noiseSeed.wrapper.hidden = values.subTool !== 'noise' && !isNoiseEdge;
    mode.wrapper.hidden = values.subTool !== 'passability';
    for (const part of [texturePicker, autoPaint]) {
      if (!part) {
        continue;
      }
      part.element.hidden = values.subTool !== 'texture';
      if (values.subTool === 'texture') {
        part.refresh();
      } else {
        part.close();
      }
    }
    flammability.wrapper.hidden = values.subTool !== 'passability' || values.mode !== 'flammability';
  };

  root.append(
    subTool.wrapper,
    size.wrapper,
    strength.wrapper,
    softEdge.wrapper,
    flattenHeight,
    clamp,
    noiseScale.wrapper,
    noiseSeed.wrapper,
    mode.wrapper,
    flammability.wrapper,
    ...(texturePicker ? [texturePicker.element] : []),
    edge.wrapper,
    ...(autoPaint ? [autoPaint.element] : []),
    overlay,
  );
  show();
  return {
    element: root,
    values,
    refresh: show,
    setOverlay(isOn) {
      overlay.setAttribute('aria-pressed', String(isOn));
    },
  };
};
