import { l10n } from '../../core/l10n';
import { light, scorch, system } from './effectLayers';
import type { EffectTemplate } from './effectTemplate';
import type { ParticleSpec } from './particleSpec';

const flames = (spec: Partial<ParticleSpec> & Pick<ParticleSpec, 'size'>): ParticleSpec => ({
  texture: 'EXFireScroll2.tga',
  life: [18, 26],
  every: 2,
  colours: [
    [0, 0, 0, 0],
    [255, 210, 150, 4],
    [210, 110, 40, 13],
    [0, 0, 0, 25],
  ],
  angle: [-0.15, 0.15],
  grow: [-0.12, -0.04],
  drag: 0.96,
  velocity: { axes: [[-0.1, 0.1], [-0.1, 0.1], [0.3, 0.7]] },
  sheetFrames: 16,
  ...spec,
});

const groundGlow = (size: number, colour: readonly [number, number, number]): ParticleSpec => ({
  texture: 'EXGlow02.tga',
  life: 14,
  every: 5,
  size,
  isFlat: true,
  colours: [
    [0, 0, 0, 0],
    [...colour, 7],
    [0, 0, 0, 14],
  ],
  volume: { disc: 0.5, z: 0.5 },
});

const embers = (spec: Partial<ParticleSpec>): ParticleSpec => ({
  texture: 'EXLnzFlar4.tga',
  life: [30, 55],
  size: [1.8, 3.4],
  angle: 0,
  every: [3, 6],
  colours: [
    [255, 230, 160, 0],
    [255, 130, 30, 20],
    [120, 30, 0, 40],
    [0, 0, 0, 52],
  ],
  velocity: { axes: [[-0.35, 0.35], [-0.35, 0.35], [0.5, 1.2]] },
  volume: { disc: 3, z: 4 },
  drag: 0.97,
  gravity: 0.01,
  isWindy: true,
  ...spec,
});

const smoke = (spec: Partial<ParticleSpec> & Pick<ParticleSpec, 'size'>): ParticleSpec => ({
  texture: 'EXsmokeplume.tga',
  shader: 'ALPHA',
  life: [60, 85],
  every: [6, 8],
  colours: [
    [180, 130, 90, 0],
    [115, 108, 102, 20],
    [160, 156, 150, 85],
  ],
  alpha: [
    [0, 0],
    [0.4, 15],
    [0.22, 45],
    [0, 80],
  ],
  grow: [0.18, 0.28],
  growDamping: 0.99,
  spin: [-0.015, 0.015],
  velocity: { axes: [[-0.1, 0.1], [-0.1, 0.1], [0.4, 0.6]] },
  drag: 0.98,
  drift: [0.04, 0, 0.22],
  isWindy: true,
  ...spec,
});

const fireballPuffs = (spec: Partial<ParticleSpec> & Pick<ParticleSpec, 'size'>): ParticleSpec => ({
  texture: 'EXfireballC.tga',
  shader: 'ALPHA',
  life: [16, 24],
  colours: [
    [255, 255, 255, 0],
    [255, 190, 120, 8],
    [90, 60, 50, 22],
  ],
  alpha: [
    [0, 0],
    [0.9, 2],
    [0.5, 12],
    [0, 24],
  ],
  grow: [1.2, 2],
  growDamping: 0.82,
  spin: [-0.03, 0.03],
  drag: 0.86,
  ...spec,
});

export const listFireEffects = (): EffectTemplate[] => [
  {
    id: 'campfire',
    category: 'fire',
    label: l10n.t('Campfire'),
    detail: l10n.t('Flames, rising embers and a thin smoke that go on'),
    name: 'FX_Campfire',
    layers: [
      system('Glow', groundGlow(14, [130, 65, 20])),
      system('Flames', flames({ size: [8, 11], volume: { disc: 3, z: 3 } })),
      system('Embers', embers({})),
      system('Smoke', smoke({ size: [6, 8], every: [9, 12], alpha: [[0, 0], [0.38, 20], [0, 80]] }), [['Offset', 'X:0 Y:0 Z:14']]),
    ],
  },
  {
    id: 'torch',
    category: 'fire',
    label: l10n.t('Torch'),
    detail: l10n.t('One small flickering flame with a halo and a stray spark'),
    name: 'FX_Torch',
    layers: [
      system('Halo', { ...groundGlow(20, [130, 68, 20]), isFlat: false, volume: { disc: 0.5, z: 4 } }),
      system('Flame', flames({ size: [10, 13], life: [12, 18], every: 1, velocity: { axes: [0, 0, [0.5, 0.9]] }, volume: { disc: 1, z: 3 }, colours: [[0, 0, 0, 0], [230, 180, 120, 3], [180, 90, 30, 10], [0, 0, 0, 17]] })),
      system('Sparks', embers({ size: [2, 3.2], every: [4, 8], life: [24, 40], volume: { disc: 1.5, z: 8 } })),
      light([255, 150, 60], 40, 400, 200),
    ],
  },
  {
    id: 'buildingFire',
    category: 'fire',
    label: l10n.t('Burning building'),
    detail: l10n.t('Tall flames over a wide base, heavy black smoke and embers'),
    name: 'FX_BuildingFire',
    layers: [
      system('Glow', groundGlow(70, [120, 55, 14])),
      system('Flames', flames({ size: [24, 34], count: 2, life: [24, 36], volume: { box: [24, 24, 3] }, velocity: { axes: [[-0.15, 0.15], [-0.15, 0.15], [0.7, 1.4]] } })),
      system('Smoke', smoke({ size: [24, 32], every: [3, 4], life: [90, 120], volume: { disc: 16, z: 40 }, alpha: [[0, 0], [0.8, 18], [0.55, 60], [0, 110]], colours: [[190, 125, 80, 0], [105, 96, 92, 22], [165, 158, 152, 110]] })),
      system('Embers', embers({ every: [2, 3], volume: { disc: 16, z: 12 }, life: [45, 70], velocity: { axes: [[-0.4, 0.4], [-0.4, 0.4], [0.9, 1.8]] } })),
      light([255, 140, 60], 90, 1500, 300),
    ],
  },
  {
    id: 'unitFire',
    category: 'fire',
    label: l10n.t('Burning unit'),
    detail: l10n.t('Flames licking around a figure, with a little dark smoke'),
    name: 'FX_UnitFire',
    layers: [
      system('Flames', flames({ size: [6, 9], every: 1, count: 2, life: [14, 22], volume: { disc: 3.5, height: 10, z: 7 } })),
      system('Smoke', smoke({ size: [4, 6], every: [6, 8], life: [35, 50], volume: { disc: 2, z: 16 }, alpha: [[0, 0], [0.4, 10], [0, 48]] })),
      system('Sparks', embers({ size: [1.1, 2], every: [6, 10], life: [15, 28], volume: { disc: 4, z: 8 } })),
    ],
  },
  {
    id: 'groundFire',
    category: 'fire',
    label: l10n.t('Ground fire'),
    detail: l10n.t('A patch of low flames over glowing ground, as oil or a fire spell leaves'),
    name: 'FX_GroundFire',
    layers: [
      system('Glow', groundGlow(38, [120, 45, 8])),
      system('Flames', flames({ size: [6, 11], count: 3, every: 2, life: [14, 24], volume: { disc: 17, z: 3 } })),
      system('Embers', embers({ every: [3, 5], volume: { disc: 16, z: 3 }, life: [25, 40] })),
      system('Smoke', smoke({ size: [8, 11], volume: { disc: 12, z: 12 }, alpha: [[0, 0], [0.22, 20], [0, 75]] })),
      scorch(18),
    ],
  },
  {
    id: 'fireball',
    category: 'fire',
    label: l10n.t('Fireball impact'),
    detail: l10n.t('A spell fireball bursting: flash, rolling fire, sparks and a burn mark'),
    name: 'FX_Fireball',
    layers: [
      system('Flash', { texture: 'EXStarburst.tga', life: 14, size: 34, lasts: 1, isOneShot: true, colours: [[255, 245, 220, 0], [255, 140, 40, 7], [0, 0, 0, 14]], grow: 3, growDamping: 0.8, angle: 0, volume: { disc: 0.5, z: 10 } }),
      system('Shell', fireballPuffs({ texture: 'EXfireballe.tga', size: [6, 12], count: 14, lasts: 1, isOneShot: true, life: [20, 34], colours: [[255, 235, 200, 0], [235, 110, 45, 10], [55, 25, 20, 26]], alpha: [[0, 0], [1, 2], [0.7, 18], [0, 34]], velocity: { sphere: [1, 3.2] }, drag: 0.87, volume: { sphere: 4 }, drift: [0, 0, 0.35] }), [['Offset', 'X:0 Y:0 Z:12']]),
      system('Tongues', flames({ size: [8, 11], lasts: 1, isOneShot: true, count: 22, life: [14, 24], angle: [-3.14, 3.14], grow: [0.1, 0.4], velocity: { sphere: [1.8, 3.6] }, volume: { sphere: 3 }, drag: 0.89, colours: [[255, 230, 150, 0], [240, 120, 30, 9], [0, 0, 0, 24]] }), [['Offset', 'X:0 Y:0 Z:12']]),
      system('Smoke', smoke({ size: [12, 17], lasts: 1, isOneShot: true, count: 10, every: 1, wait: 8, life: [50, 75], colours: [[150, 85, 50, 0], [85, 75, 72, 18], [130, 125, 122, 70]], alpha: [[0, 0], [0.6, 8], [0.35, 35], [0, 70]], velocity: { sphere: [0.3, 1.2] }, volume: { sphere: 8 }, drag: 0.93 }), [['Offset', 'X:0 Y:0 Z:12']]),
      system('Sparks', embers({ size: [3, 5.5], count: 45, lasts: 1, isOneShot: true, life: [24, 44], velocity: { sphere: [2.2, 4.2] }, volume: { sphere: 2 }, gravity: -0.1, drag: 0.95, isWindy: false }), [['Offset', 'X:0 Y:0 Z:10']]),
      light([255, 150, 60], 100, 700),
      scorch(18),
    ],
  },
  {
    id: 'spectralFire',
    category: 'fire',
    label: l10n.t('Blue spell fire'),
    detail: l10n.t('Cold blue flames with drifting motes, for wraiths and elven magic'),
    name: 'FX_BlueFire',
    layers: [
      system('Glow', groundGlow(18, [30, 70, 130])),
      system('Flames', flames({ texture: 'EXFireScroll2blue.tga', size: [8, 13], volume: { disc: 3, z: 3 }, colours: [[0, 0, 0, 0], [190, 220, 255, 4], [80, 130, 220, 14], [0, 0, 0, 26]] })),
      system('Motes', embers({ colours: [[220, 240, 255, 0], [90, 160, 255, 22], [0, 0, 0, 50]], every: [2, 4], gravity: 0.015 })),
    ],
  },
  {
    id: 'greenFire',
    category: 'fire',
    label: l10n.t('Green spell fire'),
    detail: l10n.t('Sickly green witch flames under a dim haze'),
    name: 'FX_GreenFire',
    layers: [
      system('Glow', groundGlow(18, [30, 110, 40])),
      system('Flames', flames({ texture: 'EXFire01.tga', sheetFrames: undefined, size: [9, 14], every: 2, count: 2, life: [16, 24], volume: { disc: 3, z: 4 }, spin: [-0.02, 0.02], colours: [[0, 0, 0, 0], [130, 255, 100, 4], [30, 140, 50, 13], [0, 0, 0, 23]] })),
      system('Motes', embers({ colours: [[210, 255, 170, 0], [70, 200, 60, 22], [0, 0, 0, 50]] })),
      system('Haze', smoke({ size: [6, 8], every: [10, 14], colours: [[60, 90, 50, 0], [70, 90, 65, 80]], alpha: [[0, 0], [0.22, 20], [0, 75]], volume: { disc: 2, z: 14 } })),
    ],
  },
  {
    id: 'fireBreath',
    category: 'fire',
    label: l10n.t('Fire breath'),
    detail: l10n.t('A jet of flame forward along +X, as from a drake or a fire spell'),
    name: 'FX_FireBreath',
    layers: [
      system('Core', fireballPuffs({ size: [4, 6], count: 2, every: 1, lasts: 45, life: [14, 20], velocity: { axes: [[3.2, 4], [-0.5, 0.5], [-0.25, 0.35]] }, drag: 0.93, grow: [0.9, 1.3], growDamping: 0.96, volume: { disc: 1, z: 12 } })),
      system('Flames', { ...flames({ size: [5, 8] }), lasts: 45, every: 1, count: 2, life: [12, 18], grow: [0.6, 1], angle: [-3.14, 3.14], drag: 0.94, velocity: { axes: [[2.8, 4.2], [-0.6, 0.6], [-0.3, 0.45]] }, volume: { disc: 1, z: 12 }, colours: [[255, 220, 140, 0], [220, 100, 30, 8], [0, 0, 0, 18]] }),
      system('Sparks', embers({ lasts: 45, every: 1, size: [1.4, 2.6], life: [16, 30], velocity: { axes: [[2.5, 5], [-0.9, 0.9], [-0.6, 0.9]] }, drag: 0.94, volume: { disc: 1, z: 12 }, isWindy: false })),
      light([255, 140, 50], 80, 500, 200),
    ],
  },
  {
    id: 'fireRing',
    category: 'fire',
    label: l10n.t('Fire ring burst'),
    detail: l10n.t('A ring of fire racing out from the middle'),
    name: 'FX_FireRing',
    layers: [
      system('Wave', { texture: 'EXHPicFireblast1.tga', life: 22, size: 6, lasts: 1, isOneShot: true, isFlat: true, colours: [[255, 160, 60, 0], [200, 80, 20, 12], [0, 0, 0, 22]], grow: 4.6, growDamping: 0.91, volume: { disc: 0.5, z: 1 } }),
      system('Flames', { ...flames({ size: [7, 11] }), lasts: 1, isOneShot: true, count: 60, life: [18, 26], velocity: { out: [3, 3.6], up: [0.1, 0.5] }, drag: 0.9, volume: { disc: 5, isHollow: true, z: 3 }, colours: [[255, 210, 140, 0], [220, 100, 30, 12], [0, 0, 0, 24]] }),
      system('Sparks', embers({ lasts: 1, isOneShot: true, count: 40, velocity: { out: [2, 4.2], up: [0.5, 1.6] }, drag: 0.93, gravity: -0.05, volume: { disc: 5, isHollow: true, z: 3 }, isWindy: false })),
      light([255, 140, 50], 120, 700),
      scorch(30),
    ],
  },
  {
    id: 'embers',
    category: 'fire',
    label: l10n.t('Drifting embers'),
    detail: l10n.t('Sparks floating up over an area, as after a fire'),
    name: 'FX_Embers',
    layers: [
      system('Embers', embers({ every: 1, count: 2, size: [3.5, 6], life: [60, 110], volume: { disc: 26, z: 2 }, velocity: { axes: [[-0.2, 0.2], [-0.2, 0.2], [0.2, 0.7]] }, drag: 0.99, gravity: 0.003, colours: [[0, 0, 0, 0], [255, 170, 60, 12], [200, 60, 10, 60], [0, 0, 0, 100]] })),
      system('Clusters', { texture: 'EXEmbersLight.tga', life: [40, 60], size: [20, 30], every: [3, 5], colours: [[0, 0, 0, 0], [255, 170, 60, 15], [0, 0, 0, 55]], spin: [-0.01, 0.01], volume: { disc: 16, z: 8 }, drift: [0, 0, 0.3] }),
    ],
  },
];
