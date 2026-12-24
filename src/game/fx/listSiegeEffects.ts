import { l10n } from '../../core/l10n';
import { shake, system } from './effectLayers';
import type { EffectTemplate } from './effectTemplate';
import type { ParticleSpec } from './particleSpec';

const cloud = (spec: Partial<ParticleSpec> & Pick<ParticleSpec, 'size' | 'colours'>): ParticleSpec => ({
  texture: 'EXsmokeplume.tga',
  shader: 'ALPHA',
  life: [60, 90],
  alpha: [
    [0, 0],
    [0.6, 8],
    [0.35, 45],
    [0, 90],
  ],
  grow: [0.4, 0.8],
  growDamping: 0.96,
  spin: [-0.012, 0.012],
  drag: 0.92,
  ...spec,
});

const rubble = (spec: Partial<ParticleSpec> & Pick<ParticleSpec, 'size' | 'volume'>): ParticleSpec => ({
  texture: 'EXDebris01.tga',
  shader: 'ALPHA_TEST',
  life: [24, 40],
  colours: [[130, 122, 110, 0]],
  alpha: [[1, 0]],
  spin: [-0.2, 0.2],
  velocity: { axes: [[-1.2, 1.2], [-1.2, 1.2], [0, 1.8]] },
  gravity: -0.14,
  drag: 0.97,
  ...spec,
});

const DUST: ParticleSpec['colours'] = [
  [168, 150, 122, 0],
  [138, 126, 108, 90],
];

export const listSiegeEffects = (): EffectTemplate[] => [
  {
    id: 'collapseDust',
    category: 'siege',
    label: l10n.t('Building collapse'),
    detail: l10n.t('A wide rolling dust cloud with falling rubble and a long shake'),
    name: 'FX_Collapse',
    layers: [
      system('Roll', cloud({ size: [20, 28], colours: DUST, count: 5, lasts: 14, every: 2, velocity: { out: [1.6, 3.4], up: [0, 0.3] }, volume: { disc: 22, z: 8 } })),
      system('Billow', cloud({ size: [24, 32], colours: DUST, count: 2, lasts: 24, every: 3, velocity: { axes: [[-0.3, 0.3], [-0.3, 0.3], [0.4, 1.4]] }, volume: { box: [20, 20, 12] }, drag: 0.96 })),
      system('Rubble', rubble({ size: [2, 6], count: 4, lasts: 20, every: 2, volume: { box: [20, 20, 16] } })),
      shake('STRONG'),
    ],
  },
  {
    id: 'impactDust',
    category: 'siege',
    label: l10n.t('Impact dust'),
    detail: l10n.t('A dust cloud rolling out and debris thrown up, as where a rock lands'),
    name: 'FX_ImpactDust',
    layers: [
      system('Dust', cloud({ size: [10, 15], colours: DUST, count: 20, lasts: 1, isOneShot: true, life: [40, 60], alpha: [[0, 0], [0.6, 4], [0, 60]], velocity: { out: [1.2, 2.4], up: [0.05, 0.5] }, volume: { disc: 8, z: 3 }, drag: 0.9 })),
      system('Debris', rubble({ size: [1.5, 3.5], count: 24, lasts: 1, isOneShot: true, velocity: { axes: [[-1.5, 1.5], [-1.5, 1.5], [1.5, 3.2]] }, volume: { disc: 6, z: 2 } })),
      shake('NORMAL'),
    ],
  },
  {
    id: 'smokeColumn',
    category: 'siege',
    label: l10n.t('Smoke column'),
    detail: l10n.t('A tall dark plume over a denser base, as above a burning house'),
    name: 'FX_SmokeColumn',
    layers: [
      system('Plume', cloud({ size: [11, 15], colours: [[130, 118, 110, 0], [170, 164, 158, 60], [215, 212, 210, 170]], every: [4, 5], life: [130, 170], alpha: [[0, 0], [0.75, 20], [0.42, 90], [0, 170]], grow: [0.16, 0.24], growDamping: 0.995, velocity: { axes: [[-0.1, 0.1], [-0.1, 0.1], [0.7, 0.9]] }, drag: 0.995, drift: [0.12, 0, 0.1], isWindy: true })),
      system('Base', cloud({ size: [9, 12], colours: [[95, 80, 70, 0], [135, 128, 122, 60]], every: [3, 4], life: [40, 60], alpha: [[0, 0], [0.7, 8], [0, 60]], grow: [0.1, 0.2], velocity: { axes: [[-0.15, 0.15], [-0.15, 0.15], [0.4, 0.7]] }, volume: { disc: 4 }, drag: 0.98 })),
    ],
  },
  {
    id: 'chimneySmoke',
    category: 'siege',
    label: l10n.t('Chimney smoke'),
    detail: l10n.t('A thin pale trail of smoke bending with the wind'),
    name: 'FX_ChimneySmoke',
    layers: [
      system('Smoke', cloud({ size: [3, 4], colours: [[150, 145, 140, 0], [205, 205, 205, 100]], every: [3, 4], life: [90, 120], alpha: [[0, 0], [0.5, 12], [0.25, 60], [0, 120]], grow: [0.08, 0.14], growDamping: 0.995, velocity: { axes: [[-0.05, 0.05], [-0.05, 0.05], [0.4, 0.55]] }, drag: 0.985, drift: [0.14, 0, 0.14], isWindy: true })),
    ],
  },
  {
    id: 'sparksShower',
    category: 'siege',
    label: l10n.t('Forge sparks'),
    detail: l10n.t('Sparks spitting from an anvil or a furnace again and again'),
    name: 'FX_ForgeSparks',
    layers: [
      system('Sparks', { texture: 'EXLnzFlar4.tga', life: [14, 26], size: [2.8, 4.8], angle: 0, count: [16, 30], every: [9, 18], colours: [[255, 245, 200, 0], [255, 140, 30, 10], [0, 0, 0, 26]], velocity: { dome: [0.8, 2.2] }, volume: { disc: 1, z: 5 }, gravity: -0.12, drag: 0.96 }),
      system('Flash', { texture: 'EXLnzFlar2.tga', life: 7, size: [14, 20], every: [9, 18], colours: [[200, 120, 50, 0], [0, 0, 0, 5]], angle: 0, volume: { disc: 0.5, z: 5 } }),
    ],
  },
];
