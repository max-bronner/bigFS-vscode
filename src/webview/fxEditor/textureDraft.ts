import { l10n } from '../../core/l10n';
import type { FxTextureShape } from '../../game/fxTextures/fxTextureShapes';
import type { FxFlipbook, FxTextureAlpha, FxTextureSettings } from '../../game/fxTextures/renderFxTexture';
import type { SaveTextureMessage } from './protocol';

export type ShapeKind = FxTextureShape['kind'];

export interface ShapeParameter {
  key: string;
  getLabel(): string;
  min: number;
  max: number;
  step: number;
}

export interface ShapePreset {
  kind: ShapeKind;
  getLabel(): string;
  shape: FxTextureShape;
  parameters: readonly ShapeParameter[];
  hasSeed: boolean;
}

const fraction = (key: string, getLabel: () => string, min: number, max: number): ShapeParameter => ({ key, getLabel, min, max, step: 0.01 });
const whole = (key: string, getLabel: () => string, min: number, max: number): ShapeParameter => ({ key, getLabel, min, max, step: 1 });

const core = fraction('core', () => l10n.t('Core'), 0, 0.95);
const falloff = { ...fraction('falloff', () => l10n.t('Falloff'), 0.25, 8), step: 0.05 };

export const SHAPE_PRESETS: readonly ShapePreset[] = [
  { kind: 'glow', getLabel: () => l10n.t('Glow'), shape: { kind: 'glow', core: 0.1, falloff: 2 }, parameters: [core, falloff], hasSeed: false },
  {
    kind: 'ring',
    getLabel: () => l10n.t('Ring'),
    shape: { kind: 'ring', radius: 0.6, width: 0.2, softness: 0.6 },
    parameters: [fraction('radius', () => l10n.t('Radius'), 0, 1), fraction('width', () => l10n.t('Width'), 0.01, 1), fraction('softness', () => l10n.t('Softness'), 0, 1)],
    hasSeed: false,
  },
  {
    kind: 'star',
    getLabel: () => l10n.t('Star'),
    shape: { kind: 'star', rays: 6, rayLength: 0.9, rayWidth: 0.08, coreGlow: 0.6 },
    parameters: [
      whole('rays', () => l10n.t('Rays'), 1, 32),
      fraction('rayLength', () => l10n.t('Ray length'), 0.05, 1),
      { ...fraction('rayWidth', () => l10n.t('Ray width'), 0.005, 0.5), step: 0.005 },
      fraction('coreGlow', () => l10n.t('Core glow'), 0, 1),
    ],
    hasSeed: false,
  },
  {
    kind: 'streak',
    getLabel: () => l10n.t('Streak'),
    shape: { kind: 'streak', length: 0.9, width: 0.15, taper: 0.7 },
    parameters: [fraction('length', () => l10n.t('Length'), 0.05, 1), fraction('width', () => l10n.t('Width'), 0.01, 1), fraction('taper', () => l10n.t('Taper'), 0, 1)],
    hasSeed: false,
  },
  {
    kind: 'puff',
    getLabel: () => l10n.t('Puff'),
    shape: { kind: 'puff', noiseScale: 0.4, octaves: 4, seed: 1, edgeFalloff: 0.5 },
    parameters: [fraction('noiseScale', () => l10n.t('Noise scale'), 0.05, 1), whole('octaves', () => l10n.t('Octaves'), 1, 8), fraction('edgeFalloff', () => l10n.t('Edge falloff'), 0.05, 1)],
    hasSeed: true,
  },
  {
    kind: 'flare',
    getLabel: () => l10n.t('Flare'),
    shape: { kind: 'flare', core: 0.05, falloff: 3, ringRadius: 0.55, ringWidth: 0.08, rays: 4, rayLength: 0.95 },
    parameters: [
      core,
      falloff,
      fraction('ringRadius', () => l10n.t('Ring radius'), 0, 1),
      fraction('ringWidth', () => l10n.t('Ring width'), 0.01, 1),
      whole('rays', () => l10n.t('Rays'), 0, 32),
      fraction('rayLength', () => l10n.t('Ray length'), 0.05, 1),
    ],
    hasSeed: false,
  },
  {
    kind: 'sparkles',
    getLabel: () => l10n.t('Sparkles'),
    shape: { kind: 'sparkles', count: 24, seed: 1, minSize: 0.03, maxSize: 0.1 },
    parameters: [whole('count', () => l10n.t('Count'), 1, 256), fraction('minSize', () => l10n.t('Smallest'), 0.01, 0.5), fraction('maxSize', () => l10n.t('Largest'), 0.01, 0.5)],
    hasSeed: true,
  },
];

export interface TextureDraft {
  kind: ShapeKind;
  shapes: Record<ShapeKind, FxTextureShape>;
  size: number;
  colour: [number, number, number];
  isGreyscale: boolean;
  alpha: FxTextureAlpha;
  flipbook: FxFlipbook;
  hasFlipbook: boolean;
  stem: string;
}

export const createTextureDraft = (isAdditive: boolean): TextureDraft => ({
  kind: SHAPE_PRESETS[0].kind,
  shapes: Object.fromEntries(SHAPE_PRESETS.map((preset) => [preset.kind, { ...preset.shape }])) as Record<ShapeKind, FxTextureShape>,
  size: 128,
  colour: [255, 200, 120],
  isGreyscale: false,
  alpha: isAdditive ? 'brightness' : 'separate',
  flipbook: { frames: 16, framesPerRow: 4, scaleFrom: 0.4, scaleTo: 1, fadeFrom: 1, fadeTo: 0 },
  hasFlipbook: false,
  stem: '',
});

export const getDraftSettings = (draft: TextureDraft, size = draft.size): FxTextureSettings => ({
  size,
  shape: draft.shapes[draft.kind],
  alpha: draft.alpha,
  ...(draft.isGreyscale ? {} : { colour: draft.colour }),
  ...(draft.hasFlipbook ? { flipbook: draft.flipbook } : {}),
});

export const createSaveTextureMessage = (draft: TextureDraft, revision: number, definition: string): SaveTextureMessage => ({
  kind: 'saveTexture',
  revision,
  definition,
  stem: draft.stem.trim().toLowerCase(),
  settings: getDraftSettings(draft),
});
