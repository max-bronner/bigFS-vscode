import { element } from '../shared/element';
import { createNumberOption, createSelectOption } from './createToolOptionField';
import { BRUSH_SIZES, BRUSH_STRENGTHS, DEFAULT_BRUSH } from './brush/brushCore';
import type { BrushSettings } from './brush/brushCore';
import { FLAMMABILITY_VALUES, PASSABILITY_MODES } from './brush/passabilityPaint';
import type { PassabilityMode } from './brush/passabilityPaint';
import { SOFTEN_MERGES } from './brush/edgeSoftenPaint';
import { TEXTURE_EDGES, TEXTURE_MERGES } from './brush/texturePaint';
import type { TextureEdge } from './brush/texturePaint';
import type { BrushMerge } from '../../game/mapbrush/mapBrush';
import type { SoftenMerge } from '../../game/terrain/softenEdges';
import type { AutoPaintPopover } from './autoPaintPopover';
import { DEFAULT_CLIFF_SETTINGS, createCliffMenu, createCliffTexturePicker } from './cliffMenu';
import { createOptionMenu } from '../shared/createOptionMenu';
import type { CliffSettings, CliffTextureHost } from './cliffMenu';
import type { TexturePicker } from './texturePicker';
import { l10n } from '../../core/l10n';

export type TerrainSubTool = 'raise' | 'lower' | 'flatten' | 'smooth' | 'noise' | 'ramp' | 'passability' | 'texture' | 'softenEdges';

export const TERRAIN_SUB_TOOLS: readonly { id: TerrainSubTool; label: string }[] = [
  { id: 'raise', label: l10n.t('Raise') },
  { id: 'lower', label: l10n.t('Lower') },
  { id: 'flatten', label: l10n.t('Flatten') },
  { id: 'smooth', label: l10n.t('Smooth') },
  { id: 'noise', label: l10n.t('Noise') },
  { id: 'ramp', label: l10n.t('Ramp') },
  { id: 'passability', label: l10n.t('Passability') },
  { id: 'texture', label: l10n.t('Texture') },
  { id: 'softenEdges', label: l10n.t('Soften edges') },
];

export type TexturePaintMode = 'texture' | 'cliffFace' | 'noCliffFace';

export const TEXTURE_PAINT_MODES: readonly { value: TexturePaintMode; label: string }[] = [
  { value: 'texture', label: l10n.t('Texture') },
  { value: 'cliffFace', label: l10n.t('Cliff face') },
  { value: 'noCliffFace', label: l10n.t('No cliff face') },
];

export interface TerrainToolValues extends CliffSettings {
  subTool: TerrainSubTool;
  brush: BrushSettings;
  isClampedToBuildable: boolean;
  flattenHeight: number | undefined;
  noiseScale: number;
  noiseSeed: number;
  mode: PassabilityMode;
  flammability: number;
  textureClass: number | undefined;
  mapBrushName: string | undefined;
  textureEdge: TextureEdge;
  textureMerge: BrushMerge;
  softenMerge: SoftenMerge;
  texturePaintMode: TexturePaintMode;
}

export interface TerrainToolOptions {
  readonly element: HTMLElement;
  readonly values: TerrainToolValues;
  refresh(): void;
  setOverlay(isOn: boolean): void;
}

export const DEFAULT_TEXTURE_EDGE: Readonly<Pick<TerrainToolValues, 'textureEdge' | 'textureMerge'>> = { textureEdge: 'soft', textureMerge: 'outwards' };

export const isTextureEdgeChanged = (values: Pick<TerrainToolValues, 'textureEdge' | 'textureMerge'>): boolean =>
  values.textureEdge !== DEFAULT_TEXTURE_EDGE.textureEdge || values.textureMerge !== DEFAULT_TEXTURE_EDGE.textureMerge;

export const formatEdgeLabel = (edge: TextureEdge): string =>
  l10n.t('Edge: {0}', TEXTURE_EDGES.find((choice) => choice.value === edge)?.label ?? edge);

const NOISE_SCALES = { min: 2, max: 64 } as const;

const createNumber = (label: string, title: string, min: number, max: number, read: () => number, write: (value: number) => void, suffix = '') =>
  createNumberOption({ label, title, min, max, suffix }, read, write);

const createSelect = createSelectOption;

export const createTerrainToolOptions = (
  onChange: () => void,
  onOverlay: () => void,
  texturePicker?: Pick<TexturePicker, 'element' | 'refresh' | 'close'>,
  autoPaint?: Pick<AutoPaintPopover, 'element' | 'refresh' | 'close'>,
  cliffTexture?: CliffTextureHost,
  softenMap?: () => void,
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
    mapBrushName: undefined,
    ...DEFAULT_TEXTURE_EDGE,
    softenMerge: 'auto',
    texturePaintMode: 'texture',
    ...DEFAULT_CLIFF_SETTINGS,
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
  const cliffMenu = createCliffMenu(values, () => changed(() => undefined), cliffTexture);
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
  const textureMerge = createSelect(
    l10n.t('Merge'),
    l10n.t('Which way a soft edge fades: Mixed sinks part of the rim under the ground so it breaks up, Outwards fades the texture out over the ground, Inwards fades the ground in over it'),
    TEXTURE_MERGES,
    () => values.textureMerge,
    (value) => changed(() => (values.textureMerge = value)),
  );
  const softenMerge = createSelect(
    l10n.t('Merge'),
    l10n.t('Which texture fades over the other at a hard edge: Auto keeps the way the edges beside it fade, Outwards fades the inner texture out over its surroundings, Inwards fades the surroundings in over it, Hard takes the fades under the brush away. The inner texture is the one the stroke starts on, else the smaller patch'),
    SOFTEN_MERGES,
    () => values.softenMerge,
    (value) => changed(() => (values.softenMerge = value)),
  );
  const paintMode = createSelect(
    l10n.t('Paint'),
    l10n.t('What a stroke paints: the texture, cliff faces on the steep cells without one, or no cliff faces, which leaves those cells their own texture stretched · Shift turns the two cliff paints round'),
    TEXTURE_PAINT_MODES,
    () => values.texturePaintMode,
    (value) => changed(() => (values.texturePaintMode = value)),
  );
  const edgeMenu = createOptionMenu({
    label: l10n.t('Edge'),
    title: l10n.t('How a stroke meets the texture around it, and which way its edge fades'),
    onOpen: () => show(),
  });
  const edgeSoft = createNumber(
    l10n.t('Dither'),
    l10n.t('The share of the radius the noise dithers over toward its rim'),
    0,
    100,
    () => Math.round(values.brush.softEdge * 100),
    (value) => changed(() => (values.brush.softEdge = value / 100)),
    '%',
  );
  const edgeScale = createNumber(l10n.t('Scale'), l10n.t('Cells between the noise\'s hills'), NOISE_SCALES.min, NOISE_SCALES.max, () => values.noiseScale, (value) =>
    changed(() => (values.noiseScale = value)),
  );
  const edgeSeed = createNumber(l10n.t('Seed'), l10n.t('The noise\'s seed: the same seed lays the same noise'), 0, 999999, () => values.noiseSeed, (value) =>
    changed(() => (values.noiseSeed = value)),
  );
  const edgeControls = [edge, textureMerge, edgeSoft, edgeScale, edgeSeed];

  for (const control of edgeControls) {
    control.wrapper.classList.replace('tool-option', 'option-menu-row');
  }
  edgeMenu.panel.append(...edgeControls.map((control) => control.wrapper));

  const cliffClass = cliffTexture && createCliffTexturePicker(cliffTexture);
  const softenAll = element('button', l10n.t('Soften all hard edges'), 'tool-toggle');

  softenAll.type = 'button';
  softenAll.title = l10n.t('Lays the blends that soften every hard texture edge of the map, keeping each cell\'s texture; one undo step');
  softenAll.onclick = () => softenMap?.();

  const overlay = element('button', l10n.t('Overlay · K'), 'tool-toggle');

  overlay.type = 'button';
  overlay.title = l10n.t('Cliffs hatched red and ground a 40×40 building cannot stand on in orange (K)');
  overlay.setAttribute('aria-pressed', 'false');
  overlay.onclick = () => onOverlay();

  const show = () => {
    [subTool, size, strength, softEdge, noiseScale, noiseSeed, mode, flammability, softenMerge, paintMode, ...edgeControls].forEach((control) => control.show());

    const isPaint = values.subTool === 'passability' || values.subTool === 'texture' || values.subTool === 'softenEdges';
    const isSculpt = !isPaint;
    const isTexturePaint = values.subTool === 'texture' && values.texturePaintMode === 'texture';
    const isNoiseEdge = isTexturePaint && values.textureEdge === 'noise';

    strength.wrapper.hidden = !isSculpt || values.subTool === 'ramp';
    softEdge.wrapper.hidden = !isSculpt;
    cliffMenu.element.hidden = !isSculpt && values.subTool !== 'texture';
    if (cliffMenu.element.hidden) {
      cliffMenu.close();
    } else {
      cliffMenu.refresh();
    }
    paintMode.wrapper.hidden = values.subTool !== 'texture';
    edgeMenu.element.hidden = !isTexturePaint;
    if (edgeMenu.element.hidden) {
      edgeMenu.close();
    }
    edgeMenu.setLabel(formatEdgeLabel(values.textureEdge));
    edgeMenu.setChanged(isTextureEdgeChanged(values));
    textureMerge.wrapper.hidden = values.textureEdge === 'hard';
    edgeSoft.wrapper.hidden = edgeScale.wrapper.hidden = edgeSeed.wrapper.hidden = !isNoiseEdge;
    edgeMenu.place();
    softenMerge.wrapper.hidden = values.subTool !== 'softenEdges';
    if (cliffClass) {
      cliffClass.element.hidden = values.subTool !== 'texture';
      if (cliffClass.element.hidden) {
        cliffClass.close();
      } else {
        cliffClass.show();
      }
    }
    softenAll.hidden = !softenMap || values.subTool !== 'softenEdges';
    flattenHeight.hidden = values.subTool !== 'flatten';
    flattenHeight.textContent = l10n.t('Height {0}', values.flattenHeight === undefined ? l10n.t('of start') : values.flattenHeight.toFixed(1));
    clamp.hidden = values.subTool !== 'flatten';
    clamp.setAttribute('aria-pressed', String(values.isClampedToBuildable));
    noiseScale.wrapper.hidden = noiseSeed.wrapper.hidden = values.subTool !== 'noise';
    mode.wrapper.hidden = values.subTool !== 'passability';
    for (const part of [texturePicker, autoPaint]) {
      if (!part) {
        continue;
      }

      const isShown = isTexturePaint && (part === texturePicker || values.mapBrushName === undefined);

      part.element.hidden = !isShown;
      if (isShown) {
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
    cliffMenu.element,
    mode.wrapper,
    flammability.wrapper,
    paintMode.wrapper,
    ...(texturePicker ? [texturePicker.element] : []),
    edgeMenu.element,
    ...(autoPaint ? [autoPaint.element] : []),
    ...(cliffClass ? [cliffClass.element] : []),
    softenMerge.wrapper,
    softenAll,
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
