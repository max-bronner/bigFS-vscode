import { l10n } from '../../core/l10n';
import { system } from './effectLayers';
import type { EffectTemplate } from './effectTemplate';
import type { ParticleSpec } from './particleSpec';

const mist = (spec: Partial<ParticleSpec> & Pick<ParticleSpec, 'size' | 'colours' | 'alpha' | 'life'>): ParticleSpec => ({
  texture: 'EXsnowcloud02.tga',
  shader: 'ALPHA',
  spin: [-0.008, 0.008],
  ...spec,
});

const drops = (spec: Partial<ParticleSpec>): ParticleSpec => ({
  texture: 'EXsmokepuf07.tga',
  shader: 'ALPHA',
  life: [18, 28],
  size: [1, 2.2],
  colours: [[215, 238, 255, 0]],
  alpha: [
    [0.9, 0],
    [0, 28],
  ],
  velocity: { axes: [[-0.8, 0.8], [-0.8, 0.8], [1.2, 2.8]] },
  volume: { disc: 3, z: 1 },
  gravity: -0.16,
  ...spec,
});

const ripple = (spec: Partial<ParticleSpec>): ParticleSpec => ({
  texture: 'EXsmokering.tga',
  shader: 'ALPHA',
  life: 45,
  size: 2,
  isFlat: true,
  colours: [[210, 232, 245, 0]],
  alpha: [
    [0, 0],
    [0.5, 6],
    [0, 45],
  ],
  grow: 0.3,
  growDamping: 0.98,
  volume: { disc: 0.5, z: 0.4 },
  ...spec,
});

export const listWorldEffects = (): EffectTemplate[] => [
  {
    id: 'fogPatch',
    category: 'ambient',
    label: l10n.t('Fog patch'),
    detail: l10n.t('Low banks of fog drifting slowly over the ground'),
    name: 'FX_Fog',
    layers: [
      system('Fog', mist({ size: [28, 44], life: [120, 180], every: 2, colours: [[210, 218, 228, 0]], alpha: [[0, 0], [0.24, 40], [0.24, 110], [0, 180]], velocity: { axes: [[-0.12, 0.12], [-0.12, 0.12], 0] }, volume: { box: [60, 60, 2] }, drift: [0.12, 0, 0] })),
    ],
  },
  {
    id: 'fireflies',
    category: 'ambient',
    label: l10n.t('Fireflies'),
    detail: l10n.t('Yellow-green lights blinking and wandering at dusk'),
    name: 'FX_Fireflies',
    layers: [
      system('Halos', { texture: 'EXGlow02.tga', life: [50, 80], size: [9, 13], every: 2, colours: [[0, 0, 0, 0], [130, 190, 40, 10], [25, 45, 5, 22], [140, 190, 45, 36], [0, 0, 0, 55]], velocity: { sphere: [0.1, 0.35] }, volume: { box: [28, 28, 10] }, drift: [0, 0, 0.02], isWindy: true }, [['Offset', 'X:0 Y:0 Z:8']]),
      system('Lights', { texture: 'EXLnzFlar4.tga', angle: 0, life: [50, 80], size: [3.4, 5], every: 2, colours: [[0, 0, 0, 0], [220, 255, 120, 10], [40, 70, 15, 22], [230, 255, 110, 36], [0, 0, 0, 55]], velocity: { sphere: [0.1, 0.35] }, volume: { box: [28, 28, 10] }, drift: [0, 0, 0.02], isWindy: true }, [['Offset', 'X:0 Y:0 Z:8']]),
    ],
  },
  {
    id: 'fallingLeaves',
    category: 'ambient',
    label: l10n.t('Falling leaves'),
    detail: l10n.t('Autumn leaves tumbling down in the wind'),
    name: 'FX_FallingLeaves',
    layers: [
      system('Gold', { texture: 'EXLeaf01.tga', shader: 'ALPHA', life: [120, 160], size: [4.5, 7], every: 4, colours: [[205, 150, 45, 0]], alpha: [[0, 0], [1, 10], [1, 110], [0, 160]], spin: [-0.08, 0.08], velocity: { axes: [[-0.2, 0.2], [-0.2, 0.2], [-0.35, -0.2]] }, volume: { box: [35, 35, 6] }, drift: [0.06, 0, 0], isWindy: true }, [['Offset', 'X:0 Y:0 Z:45']]),
      system('Rust', { texture: 'EXLeaf01.tga', shader: 'ALPHA', life: [120, 160], size: [4, 6], every: 6, colours: [[160, 75, 30, 0]], alpha: [[0, 0], [1, 10], [1, 110], [0, 160]], spin: [-0.1, 0.1], velocity: { axes: [[-0.25, 0.25], [-0.25, 0.25], [-0.35, -0.2]] }, volume: { box: [35, 35, 6] }, drift: [0.06, 0, 0], isWindy: true }, [['Offset', 'X:0 Y:0 Z:45']]),
    ],
  },
  {
    id: 'snowFlurry',
    category: 'ambient',
    label: l10n.t('Snow flurry'),
    detail: l10n.t('Snow falling and blowing over a wide area'),
    name: 'FX_Snow',
    layers: [
      system('Flakes', { texture: 'EXSnowFlake2.tga', shader: 'ALPHA', life: [90, 110], size: [2.8, 4.8], count: 6, colours: [[255, 255, 255, 0]], alpha: [[0, 0], [0.95, 12], [0.95, 80], [0, 110]], velocity: { axes: [[-0.15, 0.15], [-0.15, 0.15], [-0.7, -0.5]] }, volume: { box: [45, 45, 4] }, drift: [0.15, 0, 0], isWindy: true }, [['Offset', 'X:0 Y:0 Z:60']]),
    ],
  },
  {
    id: 'rain',
    category: 'water',
    label: l10n.t('Rain shower'),
    detail: l10n.t('Falling rain with little splashes where it lands'),
    name: 'FX_Rain',
    layers: [
      system('Rain', { texture: 'EXCross02.tga', life: 14, size: [10, 13], count: 12, angle: 0, colours: [[140, 165, 205, 0]], velocity: { axes: [0, 0, [-4.2, -3.8]] }, volume: { box: [35, 35, 3] } }, [['Offset', 'X:0 Y:0 Z:55']]),
      system('Splashes', ripple({ life: 10, size: 0.6, count: 3, alpha: [[0.6, 0], [0, 10]], grow: 0.22, volume: { box: [35, 35, 0] } }), [['Offset', 'X:0 Y:0 Z:0.5']]),
    ],
  },
  {
    id: 'waterSplash',
    category: 'water',
    label: l10n.t('Water splash'),
    detail: l10n.t('A burst of spray and drops with a spreading ring'),
    name: 'FX_Splash',
    layers: [
      system('Spray', mist({ size: [4, 7], life: [18, 28], count: 14, lasts: 1, isOneShot: true, colours: [[235, 248, 255, 0], [190, 220, 240, 28]], alpha: [[0.75, 0], [0, 28]], grow: [0.2, 0.5], velocity: { axes: [[-0.6, 0.6], [-0.6, 0.6], [0.8, 2.4]] }, volume: { disc: 3, z: 1 }, gravity: -0.14, drag: 0.97 })),
      system('Drops', drops({ count: 45, lasts: 1, isOneShot: true })),
      system('Ring', ripple({ lasts: 1, isOneShot: true, size: 4, grow: 1.1, growDamping: 0.93, alpha: [[0.7, 0], [0, 45]] })),
    ],
  },
  {
    id: 'waterfallMist',
    category: 'water',
    label: l10n.t('Waterfall mist'),
    detail: l10n.t('Billowing spray and drops at the foot of a fall'),
    name: 'FX_WaterfallMist',
    layers: [
      system('Mist', mist({ size: [10, 16], life: [45, 70], every: 2, colours: [[240, 250, 255, 0], [200, 225, 240, 70]], alpha: [[0, 0], [0.5, 10], [0, 70]], grow: [0.2, 0.35], growDamping: 0.98, velocity: { axes: [[0.1, 0.6], [-0.2, 0.2], [0.3, 0.9]] }, volume: { box: [4, 22, 2] }, drag: 0.97 })),
      system('Drops', drops({ count: 3, volume: { box: [3, 22, 1] }, velocity: { axes: [[0, 0.9], [-0.4, 0.4], [1, 2.4]] } })),
      system('Foam', ripple({ every: 5, size: 3, grow: 0.35, volume: { box: [6, 20, 0] } }), [['Offset', 'X:5 Y:0 Z:0']]),
    ],
  },
  {
    id: 'ripples',
    category: 'water',
    label: l10n.t('Water ripples'),
    detail: l10n.t('Rings spreading where something stirs the water'),
    name: 'FX_Ripples',
    layers: [
      system('Rings', ripple({ every: 14, life: 75, size: 4, alpha: [[0, 0], [0.8, 10], [0, 75]], grow: 0.55 })),
      system('Glints', { texture: 'EXSparkle.tga', life: 14, size: [3, 5.5], every: 3, angle: 0, colours: [[0, 0, 0, 0], [170, 210, 235, 7], [0, 0, 0, 14]], volume: { disc: 14, z: 0.6 } }),
    ],
  },
  {
    id: 'steamVent',
    category: 'water',
    label: l10n.t('Steam vent'),
    detail: l10n.t('A jet of white steam from a crack or a hot spring'),
    name: 'FX_SteamVent',
    layers: [
      system('Jet', mist({ size: [3, 5], life: [30, 45], every: 1, colours: [[245, 248, 250, 0]], alpha: [[0, 0], [0.55, 4], [0, 45]], grow: [0.4, 0.6], growDamping: 0.97, velocity: { axes: [[-0.2, 0.2], [-0.2, 0.2], [1.8, 2.6]] }, drag: 0.93, drift: [0.06, 0, 0.3] })),
    ],
  },
];
