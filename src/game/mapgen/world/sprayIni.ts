export const SPRAY_PROXIES: readonly string[] = [
  'ParticleSysProxy',
  'ParticleSysProxy2',
  'ParticleSysProxy3',
  'CINE_ParticleSysProxy',
  'CINE_ParticleSysProxy2',
  'CINE_ParticleSysProxy3',
  'CINE_ParticleSysProxy4',
  'CINE_ParticleSysProxy5',
];

export const FALL_CLOUD = 'WtrflSteam';
export const LONG_GUSH = { proxy: 'WtrflHaze', module: 'ModuleTag_Draw' } as const;

export const GUSH_TEMPLATES: readonly string[] = [FALL_CLOUD, LONG_GUSH.proxy];

const FRAMES_PER_SECOND = 30;

export const SWELL_RATE = 0.45;

export const SPRAY_PERIOD = Math.round(((2 * Math.PI) / SWELL_RATE) * FRAMES_PER_SECOND) / FRAMES_PER_SECOND;

export type SprayKind = 'cloud' | 'jet';

export interface SpraySlot {
  proxy: string;
  delay: number;
  kind: SprayKind;
}

export type GushStyle = 'mist' | 'splash' | 'haze';

export interface GushSlot {
  proxy: string;
  module: string;
  style: GushStyle;
  half: number;
}

export type WaterEffectSlot = SpraySlot | GushSlot;

const BEGIN = '; >>> bigFS cliff spray: written by Generate, replaced when it runs again';
const END = '; <<< bigFS cliff spray';

interface SpraySystem {
  texture: string;
  life: string;
  size: string;
  count: string;
  alpha: [from: string, full: string, at: number, gone: number];
  growth: string;
  gravity: number;
  damping: string;
  velocity: [string, string, string];
  half: number;
  every?: string;
  tint?: readonly [number, number, number];
}

const SYSTEMS = {
  cloud: { texture: 'EXWater01.tga', life: '40 62', size: '7 13', count: '20 28', alpha: ['0.05 0.2', '0.6 0.85', 7, 58], growth: '1.6 3.2', gravity: -0.075, damping: '0.95 0.97', velocity: ['-1.1 1.1', '-1.1 0.1', '1 3.6'], half: 30 },
  haze: { texture: 'EXCloud02.tga', life: '90 130', size: '9 15', count: '5 7', alpha: ['0 0', '0.2 0.32', 16, 125], growth: '0.5 0.9', gravity: 0.004, damping: '0.93 0.95', velocity: ['-0.5 0.5', '-0.4 0.2', '0.5 1.3'], half: 34 },
  jet: { texture: 'EXWakeBack.tga', life: '42 54', size: '1 5', count: '16 22', alpha: ['-0.25 0', '0.45 0.7', 8, 52], growth: '1 2.6', gravity: -0.06, damping: '1 1', velocity: ['-0.4 0.4', '-0.5 0.1', '1.6 3.2'], half: 9 },
} as const satisfies Record<string, SpraySystem>;

const GUSH_UNIT = 100;

const GUSHES: Readonly<Record<GushStyle, readonly Omit<SpraySystem, 'half'>[]>> = {
  mist: [{ texture: 'EXWater01.tga', life: '30 34', size: '8 13', count: '3 5', every: '0 1', alpha: ['0.1 0.25', '0.75 0.95', 4, 31], growth: '2 3.4', gravity: -0.17, damping: '0.95 0.95', velocity: ['-0.9 0.9', '-3.4 0', '0 3.4'], tint: [165, 203, 216] }],
  splash: [
    { texture: 'EXWater01.tga', life: '26 34', size: '6 11', count: '2 5', every: '1 3', alpha: ['0.4 0.5', '0.85 1', 4, 31], growth: '1.8 3.2', gravity: -0.2, damping: '0.95 0.95', velocity: ['-1 1', '-2.6 0', '0.6 4.2'], tint: [170, 206, 218] },
    { texture: 'EXCloud02.tga', life: '110 150', size: '6 11', count: '1 2', every: '16 24', alpha: ['0 0', '0.2 0.3', 14, 145], growth: '0.4 0.7', gravity: 0.008, damping: '0.86 0.9', velocity: ['-0.3 0.3', '-0.7 0', '0.2 0.7'] },
  ],
  haze: [
    { texture: 'EXsmokeplume5.tga', life: '150 200', size: '8 12', count: '1 2', every: '4 7', alpha: ['0 0', '0.4 0.55', 20, 195], growth: '0.4 0.8', gravity: 0, damping: '0.99 1', velocity: ['-0.1 0.1', '-0.35 0.05', '0.12 0.4'], tint: [214, 240, 250] },
    { texture: 'EXWater01.tga', life: '28 34', size: '5 9', count: '1 3', every: '1 3', alpha: ['0.1 0.2', '0.5 0.7', 4, 31], growth: '1.4 2.4', gravity: -0.17, damping: '0.95 0.95', velocity: ['-0.8 0.8', '-2.4 0', '0 2'], tint: [170, 206, 218] },
  ],
};

const scaleCount = (range: string, scale: number): string => range.split(' ').map((count) => Math.max(1, Math.round(Number(count) * scale))).join(' ');

const writeSystem = (name: string, delay: number, system: SpraySystem): string => {
  const period = Math.round(SPRAY_PERIOD * FRAMES_PER_SECOND);
  const frames = ((Math.round(delay * FRAMES_PER_SECOND) % period) + period) % period;
  const [from, full, at, gone] = system.alpha;
  const [red, green, blue] = system.tint ?? [214, 230, 236];
  const [along, inland, up] = system.velocity;

  return `FXParticleSystem ${name}
  System
    Priority = VERY_LOW_OR_ABOVE
    Shader = ALPHA
    ParticleName = ${system.texture}
    Lifetime = ${system.life}
    SortLevel = 1
    Size = ${system.size}
    BurstDelay = ${system.every ?? `${period} ${period}`}
    BurstCount = ${system.count}
${system.every ? '' : `    InitialDelay = ${frames} ${frames}\n`}    IsEmitAboveGroundOnly = Yes
  End
  Color = DefaultColor
    Color1 = R:255 G:255 B:255 0
    Color2 = R:${red} G:${green} B:${blue} 30
  End
  Alpha = DefaultAlpha
    Alpha1 = ${from} 0
    Alpha2 = ${full} ${at}
    Alpha3 = 0 0 ${gone}
  End
  Update = DefaultUpdate
    SizeRate = ${system.growth}
    SizeRateDamping = 0.9 0.95
    AngleZ = -1 1
    AngularRateZ = -0.02 0.02
    AngularDamping = 1 1
    AngularDampingXY = 1 1
  End
  Physics = DefaultPhysics
    Gravity = ${system.gravity}
    VelocityDamping = ${system.damping}
  End
  EmissionVelocity = OrthoEmissionVelocity
    X = ${along}
    Y = ${inland}
    Z = ${up}
  End
  EmissionVolume = LineEmissionVolume
    StartPoint = X:-${system.half} Y:0 Z:0
    EndPoint = X:${system.half} Y:0 Z:0
  End
  Draw = DefaultDraw
  End
End
`;
};

const HAZE_LAG = 0.3;

const writeProxy = (proxy: string, module: string, systems: readonly string[]): string => `Object ${proxy}
  ReplaceModule ${module}
    Draw = W3DScriptedModelDraw ${module}_Override
      DefaultModelConditionState
        Model = NONE
${systems.map((name) => `        ParticleSysBone = None ${name}`).join('\n')}
      End
      ModelConditionState = WORLD_BUILDER
        Model = locator
      End
    End
  End
End
`;

const writeGush = ({ proxy, module, style, half }: GushSlot, slot: number): string[] => {
  const systems = GUSHES[style].map((system, part) => ({ name: `bigFSFallGush${slot + 1}${String.fromCharCode(65 + part)}`, system: { ...system, half, count: scaleCount(system.count, (2 * half) / GUSH_UNIT) } }));

  return [...systems.map(({ name, system }) => writeSystem(name, 0, system)), writeProxy(proxy, module, systems.map(({ name }) => name))];
};

export const writeSprayIni = (slots: readonly WaterEffectSlot[]): string =>
  [
    BEGIN,
    ...slots.flatMap((each, slot) => {
      if ('style' in each) {
        return writeGush(each, slot);
      }
      const { proxy, delay, kind } = each;
      const systems = [
        { name: `bigFSCliffCloud${slot + 1}`, delay, system: SYSTEMS.cloud },
        { name: `bigFSCliffHaze${slot + 1}`, delay: delay + HAZE_LAG, system: SYSTEMS.haze },
        ...(kind === 'jet' ? [{ name: `bigFSCliffJet${slot + 1}`, delay, system: SYSTEMS.jet }] : []),
      ];

      return [
        ...systems.map((each) => writeSystem(each.name, each.delay, each.system)),
        writeProxy(proxy, 'ModuleTag_01', systems.map(({ name }) => name)),
      ];
    }),
    END,
    '',
  ].join('\n');

const findSprayPart = (text: string): [from: number, to: number] | undefined => {
  const first = text.indexOf(BEGIN);
  const end = first < 0 ? -1 : text.indexOf(END, first);

  return end < 0 ? undefined : [text.lastIndexOf(BEGIN, end), end + END.length];
};

export const getSprayPart = (text: string | undefined): string | undefined => {
  const found = findSprayPart(text ?? '');

  return found && `${text!.slice(...found)}\n`;
};

export const mergeSprayIni = (text: string | undefined, part: string | undefined): string | undefined => {
  const held = text ?? '';
  const found = findSprayPart(held);
  const kept = found ? `${held.slice(0, found[0])}${held.slice(found[1]).replace(/^\r?\n/, '')}` : held;
  const joined = part ? `${kept}${kept && !kept.endsWith('\n') ? '\n' : ''}${part}` : kept;

  return joined || undefined;
};
