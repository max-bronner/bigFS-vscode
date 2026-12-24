import type { EffectTemplateLayer } from './effectTemplate';
import type { ParticleSpec } from './particleSpec';

export const system = (suffix: string, spec: ParticleSpec, nugget?: readonly (readonly [string, string])[]): EffectTemplateLayer => ({
  suffix,
  system: spec,
  ...(nugget ? { nugget } : {}),
});

export const light = (colour: readonly [number, number, number], radius: number, fall: number, rise = 0): EffectTemplateLayer => ({
  nuggetKind: 'LightPulse',
  fields: [
    ['Color', `R:${colour[0]} G:${colour[1]} B:${colour[2]}`],
    ['Radius', `${radius}`],
    ['IncreaseTime', `${rise}`],
    ['DecreaseTime', `${fall}`],
  ],
});

export const shake = (type: 'SUBTLE' | 'NORMAL' | 'STRONG'): EffectTemplateLayer => ({ nuggetKind: 'ViewShake', fields: [['Type', type]] });

export const scorch = (radius: number): EffectTemplateLayer => ({
  nuggetKind: 'TerrainScorch',
  fields: [
    ['Type', 'RANDOM'],
    ['Radius', `${radius}`],
  ],
});
