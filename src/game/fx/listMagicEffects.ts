import { l10n } from '../../core/l10n';
import { light, scorch, shake, system } from './effectLayers';
import type { EffectTemplate } from './effectTemplate';
import type { ParticleSpec } from './particleSpec';

type Colour = readonly [number, number, number];

const dim = (colour: Colour, share: number): [number, number, number] => [
  Math.round(colour[0] * share),
  Math.round(colour[1] * share),
  Math.round(colour[2] * share),
];

const fade = (colour: Colour, life: number): ParticleSpec['colours'] => [
  [0, 0, 0, 0],
  [...colour, Math.round(life * 0.3)],
  [...dim(colour, 0.6), Math.round(life * 0.65)],
  [0, 0, 0, life],
];

const circle = (texture: string, size: number, colour: Colour, spin = 0.04): ParticleSpec => ({
  texture,
  life: 30,
  every: 10,
  size,
  isFlat: true,
  colours: fade(colour, 30),
  spin,
  volume: { disc: 0.5, z: 1 },
});

const motes = (colour: Colour, spec: Partial<ParticleSpec> = {}): ParticleSpec => ({
  texture: 'EXLnzFlar4.tga',
  life: [28, 45],
  size: [2.2, 4.2],
  angle: 0,
  every: 2,
  colours: fade(colour, 45),
  velocity: { axes: [[-0.1, 0.1], [-0.1, 0.1], [0.3, 0.8]] },
  volume: { disc: 10, z: 2 },
  drag: 0.98,
  ...spec,
});

const twinkles = (colour: Colour, spec: Partial<ParticleSpec> = {}): ParticleSpec => ({
  texture: 'EXGandalfStaffFlare.tga',
  life: [12, 18],
  size: [3, 6],
  every: [2, 4],
  colours: fade(colour, 18),
  spin: [-0.05, 0.05],
  velocity: { axes: [0, 0, [0.2, 0.5]] },
  volume: { disc: 10, height: 18, z: 10 },
  ...spec,
});

const burst = { lasts: 1, isOneShot: true } as const;

const halo = (size: number, colour: Colour, z = 8): ParticleSpec => ({
  texture: 'EXGlow02.tga',
  life: 24,
  every: 8,
  size,
  colours: fade(colour, 24),
  volume: { disc: 0.5, z },
});

export const listMagicEffects = (): EffectTemplate[] => [
  {
    id: 'healSparkle',
    category: 'magic',
    label: l10n.t('Heal sparkle'),
    detail: l10n.t('Green-gold stars and motes rising round the healed'),
    name: 'FX_Heal',
    layers: [
      system('Circle', circle('EXLightAura01.tga', 20, [80, 200, 80])),
      system('Glow', halo(30, [35, 100, 40], 8)),
      system('Stars', twinkles([190, 255, 150], { lasts: 60, size: [6, 11], every: [1, 2] })),
      system('Motes', motes([130, 230, 90], { lasts: 60, every: 1, count: 2, size: [3.5, 6], volume: { disc: 12, z: 1 } })),
      light([150, 255, 120], 50, 1200, 400),
    ],
  },
  {
    id: 'holyLight',
    category: 'magic',
    label: l10n.t('Holy light'),
    detail: l10n.t('A golden shaft from above with a ring and drifting motes, for a buff'),
    name: 'FX_HolyLight',
    layers: [
      system('Shaft', { texture: 'EXCross02.tga', life: 28, every: 4, lasts: 45, count: 4, size: [70, 85], angle: 0, colours: fade([190, 160, 80], 28), volume: { disc: 7, z: 32 } }),
      system('Ring', { ...burst, texture: 'EXRing01.tga', life: 45, size: 14, isFlat: true, colours: [[255, 220, 130, 0], [200, 150, 50, 28], [0, 0, 0, 45]], grow: 2, growDamping: 0.9, volume: { disc: 0.5, z: 1 } }),
      system('Glow', { ...halo(30, [130, 105, 45], 10), lasts: 45 }),
      system('Motes', motes([255, 215, 110], { lasts: 45, every: 1 })),
      light([255, 220, 140], 90, 1800, 500),
    ],
  },
  {
    id: 'darkCurse',
    category: 'magic',
    label: l10n.t('Dark curse'),
    detail: l10n.t('Black smoke coiling up out of a violet ring'),
    name: 'FX_Curse',
    layers: [
      system('Ring', circle('EXDebuff.tga', 14, [150, 50, 190], -0.08)),
      system('Shadow', { texture: 'EXsmokeplume.tga', shader: 'ALPHA', life: [30, 45], size: [6, 9], every: 2, colours: [[150, 70, 180, 0], [70, 40, 90, 45]], alpha: [[0, 0], [0.8, 8], [0, 45]], grow: 0.12, spin: [-0.08, 0.08], velocity: { out: [-0.25, -0.1], up: [0.3, 0.8] }, volume: { disc: 11, isHollow: true, z: 2 }, drag: 0.98 }),
      system('Wisps', motes([200, 90, 255], { texture: 'EXHeal.tga', size: [9, 14], every: 1, angle: [-0.2, 0.2] })),
      light([140, 40, 180], 50, 1200, 300),
    ],
  },
  {
    id: 'frostBurst',
    category: 'magic',
    label: l10n.t('Frost burst'),
    detail: l10n.t('An icy flash, flying shards, a cold mist and frost on the ground'),
    name: 'FX_FrostBurst',
    layers: [
      system('Flash', { ...burst, texture: 'EX_IceSplat3.tga', life: 14, size: 18, colours: [[210, 240, 255, 0], [60, 130, 220, 7], [0, 0, 0, 14]], grow: 3, growDamping: 0.8, volume: { disc: 0.5, z: 6 } }),
      system('Shards', { ...burst, texture: 'EXDebris01.tga', shader: 'ALPHA_TEST', life: [20, 32], size: [1.5, 3.5], count: 36, colours: [[195, 230, 255, 0]], alpha: [[1, 0]], spin: [-0.3, 0.3], velocity: { dome: [1.2, 3] }, volume: { disc: 2, z: 3 }, gravity: -0.14, drag: 0.96 }),
      system('Mist', { ...burst, texture: 'EXsnowcloud02.tga', shader: 'ALPHA', life: [40, 60], size: [9, 13], count: 26, colours: [[225, 240, 255, 0], [160, 200, 240, 60]], alpha: [[0, 0], [0.55, 5], [0, 60]], grow: [0.4, 0.8], growDamping: 0.94, velocity: { out: [1, 2.6], up: [0, 0.2] }, volume: { disc: 5, z: 3 }, drag: 0.9 }),
      system('Frost', { ...burst, texture: 'EXSnowPrint.tga', shader: 'ALPHA', life: 110, size: 4, isFlat: true, colours: [[215, 235, 255, 0]], alpha: [[0.7, 0], [0.6, 70], [0, 110]], grow: 2.6, growDamping: 0.85, volume: { disc: 0.5, z: 0.6 } }),
      light([150, 200, 255], 80, 800),
    ],
  },
  {
    id: 'lightningStrike',
    category: 'magic',
    label: l10n.t('Lightning strike'),
    detail: l10n.t('A flickering bolt from the sky, a ground flash, sparks and a burn'),
    name: 'FX_Lightning',
    layers: [
      system('Bolt', { texture: 'EXsarumanbolt2.tga', life: 4, every: 2, lasts: 14, size: [68, 74], angle: [-0.04, 0.04], colours: [[255, 255, 255, 0], [130, 160, 255, 3], [0, 0, 0, 4]], volume: { disc: 1, z: 31 } }),
      system('Fork', { texture: 'EXsarumanbolt.tga', life: 3, every: 3, lasts: 14, wait: 1, size: [52, 60], angle: [-0.25, 0.25], colours: [[180, 200, 255, 0], [0, 0, 0, 3]], volume: { disc: 5, z: 24 } }),
      system('Hit', { texture: 'EXLnzFlar2.tga', life: 8, every: 3, lasts: 14, size: [24, 34], colours: [[220, 230, 255, 0], [70, 90, 220, 4], [0, 0, 0, 8]], angle: 0, volume: { disc: 0.5, z: 3 } }),
      system('Arcs', { texture: 'EXBoltRadial.tga', life: 5, every: 2, lasts: 24, size: [13, 18], isFlat: true, colours: [[190, 200, 255, 0], [0, 0, 0, 5]], volume: { disc: 0.5, z: 1 } }),
      system('Sparks', { ...burst, texture: 'EXLnzFlar4.tga', life: [14, 28], size: [3, 5], angle: 0, count: 40, colours: [[220, 230, 255, 0], [90, 110, 255, 14], [0, 0, 0, 28]], velocity: { dome: [0.7, 1.8] }, volume: { disc: 1, z: 2 }, gravity: -0.1, drag: 0.92 }),
      light([190, 200, 255], 160, 700),
      shake('NORMAL'),
      scorch(14),
    ],
  },
  {
    id: 'poisonCloud',
    category: 'magic',
    label: l10n.t('Poison cloud'),
    detail: l10n.t('A low, churning green fog that lingers'),
    name: 'FX_PoisonCloud',
    layers: [
      system('Fog', { texture: 'EXsmokeplume.tga', shader: 'ALPHA', life: [70, 100], size: [12, 18], every: 3, colours: [[170, 220, 50, 0], [95, 170, 40, 50], [80, 105, 55, 100]], alpha: [[0, 0], [0.7, 20], [0, 100]], grow: 0.08, spin: [-0.02, 0.02], velocity: { axes: [[-0.2, 0.2], [-0.2, 0.2], [0, 0.08]] }, volume: { disc: 20, z: 6 } }),
      system('Bubbles', motes([150, 230, 40], { size: [2, 3.6], volume: { disc: 20, z: 1 }, velocity: { axes: [0, 0, [0.1, 0.35]] } })),
      system('Stain', circle('EXGlow02.tga', 26, [30, 60, 5], 0)),
    ],
  },
  {
    id: 'portal',
    category: 'magic',
    label: l10n.t('Summoning portal'),
    detail: l10n.t('Turning vortexes on the ground with a pillar of motes'),
    name: 'FX_Portal',
    layers: [
      system('Vortex', { ...circle('EXWhilrpoolB.tga', 14, [120, 95, 235], 0.14), shader: 'ALPHA', colours: [[120, 95, 235, 0]], alpha: [[0, 0], [0.8, 10], [0, 30]] }),
      system('Counter', { ...circle('EXWindVortex.tga', 24, [120, 140, 255], -0.09), every: 6 }),
      system('Rim', circle('EXLightAura01.tga', 19, [140, 90, 255])),
      system('Pillar', motes([150, 140, 255], { every: 1, count: 2, velocity: { axes: [0, 0, [0.7, 1.6]] }, volume: { disc: 13, isHollow: true, z: 1 }, drag: 0.99 })),
      light([120, 90, 255], 80, 1500, 500),
    ],
  },
  {
    id: 'magicAura',
    category: 'magic',
    label: l10n.t('Magic aura'),
    detail: l10n.t('A soft core, motes circling up and sparkles'),
    name: 'FX_MagicAura',
    layers: [
      system('Core', halo(34, [50, 90, 190], 9)),
      system('Ring', circle('EXhpenergytics.tga', 17, [110, 160, 255], 0.09)),
      system('Swirl', circle('EXWindVortex.tga', 22, [90, 120, 255], -0.12)),
      system('Motes', motes([150, 195, 255], { every: 1, size: [3.2, 5.5], volume: { disc: 13, isHollow: true, z: 2 } })),
      system('Stars', twinkles([210, 225, 255], { every: [3, 5], size: [6, 10] })),
    ],
  },
  {
    id: 'levelUp',
    category: 'magic',
    label: l10n.t('Level up'),
    detail: l10n.t('A golden ring widening, a burst of stars and streaks going up'),
    name: 'FX_LevelUp',
    layers: [
      system('Ring', { ...burst, texture: 'EXRing01.tga', life: 26, size: 5, isFlat: true, colours: [[255, 225, 140, 0], [200, 140, 40, 14], [0, 0, 0, 26]], grow: 2, growDamping: 0.88, volume: { disc: 0.5, z: 1 } }),
      system('Streaks', motes([255, 205, 90], { texture: 'EXCross02.tga', lasts: 16, size: [12, 20], every: 1, count: 2, angle: 0, velocity: { axes: [0, 0, [1, 2]] }, life: [18, 28], volume: { disc: 9, isHollow: true, z: 6 } })),
      system('Stars', twinkles([255, 235, 170], { lasts: 30, every: 1 })),
      light([255, 210, 120], 70, 1000),
    ],
  },
  {
    id: 'arcaneBlast',
    category: 'magic',
    label: l10n.t('Arcane blast'),
    detail: l10n.t('A violet burst with a ring and a spray of motes, for spell hits'),
    name: 'FX_ArcaneBlast',
    layers: [
      system('Core', { ...burst, texture: 'EXhpicsubtle.tga', life: 16, size: 24, colours: [[255, 255, 255, 0], [160, 90, 200, 8], [0, 0, 0, 16]], grow: 2.4, growDamping: 0.82, volume: { disc: 0.5, z: 8 } }),
      system('Ring', { ...burst, texture: 'EXRing01.tga', life: 18, size: 6, isFlat: true, colours: [[210, 140, 255, 0], [0, 0, 0, 18]], grow: 2.6, growDamping: 0.85, volume: { disc: 0.5, z: 1 } }),
      system('Spray', motes([190, 130, 255], { ...burst, count: 45, life: [16, 30], colours: [[255, 230, 255, 0], [150, 70, 255, 12], [0, 0, 0, 30]], velocity: { sphere: [1, 2.6] }, volume: { sphere: 2 }, drag: 0.92 }), [['Offset', 'X:0 Y:0 Z:8']]),
      light([180, 110, 255], 80, 500),
    ],
  },
];
