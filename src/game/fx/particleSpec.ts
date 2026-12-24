export type Spread = number | readonly [number, number];

export type SpecVelocity =
  | { axes: readonly [Spread, Spread, Spread] }
  | { sphere: Spread }
  | { dome: Spread }
  | { out: Spread; up?: Spread };

export type SpecVolume =
  | { sphere: number; isHollow?: boolean }
  | { disc: number; isHollow?: boolean; height?: number; z?: number }
  | { box: readonly [number, number, number] };

export interface ParticleSpec {
  texture: string;
  shader?: 'ALPHA' | 'ALPHA_TEST';
  life: Spread;
  size: Spread;
  count?: Spread;
  every?: Spread;
  lasts?: number;
  isOneShot?: boolean;
  wait?: number;
  isFlat?: boolean;
  colours: readonly (readonly [number, number, number, number])[];
  alpha?: readonly (readonly [number, number])[];
  grow?: Spread;
  growDamping?: Spread;
  angle?: Spread;
  spin?: Spread;
  velocity?: SpecVelocity;
  volume?: SpecVolume;
  drag?: Spread;
  gravity?: number;
  drift?: readonly [number, number, number];
  sheetFrames?: number;
  isWindy?: boolean;
}

const writeSpread = (value: Spread): string => (typeof value === 'number' ? `${value} ${value}` : `${value[0]} ${value[1]}`);

const writeModule = (header: string, fields: readonly (readonly [string, string])[]): string[] => [
  `  ${header}`,
  ...fields.map(([field, value]) => `    ${field} = ${value}`),
  '  End',
];

const writePoint = ([x, y, z]: readonly [number, number, number]): string => `X:${x} Y:${y} Z:${z}`;

const writeVelocity = (velocity: SpecVelocity | undefined): string[] => {
  if (velocity && 'sphere' in velocity) {
    return writeModule('EmissionVelocity = SphericalEmissionVelocity', [['Speed', writeSpread(velocity.sphere)]]);
  }
  if (velocity && 'dome' in velocity) {
    return writeModule('EmissionVelocity = HemisphericalEmissionVelocity', [['Speed', writeSpread(velocity.dome)]]);
  }
  if (velocity && 'out' in velocity) {
    return writeModule('EmissionVelocity = OutwardEmissionVelocity', [
      ['Speed', writeSpread(velocity.out)],
      ['OtherSpeed', writeSpread(velocity.up ?? 0)],
    ]);
  }

  const [x, y, z] = velocity?.axes ?? [0, 0, 0];

  return writeModule('EmissionVelocity = OrthoEmissionVelocity', [
    ['X', writeSpread(x)],
    ['Y', writeSpread(y)],
    ['Z', writeSpread(z)],
  ]);
};

const writeVolume = (volume: SpecVolume | undefined): string[] => {
  if (!volume) {
    return writeModule('EmissionVolume = PointEmissionVolume', []);
  }
  if ('sphere' in volume) {
    return writeModule('EmissionVolume = SphereEmissionVolume', [
      ['Radius', `${volume.sphere}`],
      ...(volume.isHollow ? [['IsHollow', 'Yes'] as const] : []),
    ]);
  }
  if ('disc' in volume) {
    return writeModule('EmissionVolume = CylinderEmissionVolume', [
      ['Radius', `${volume.disc}`],
      ['Length', `${volume.height ?? 0}`],
      ['Offset', writePoint([0, 0, volume.z ?? 0])],
      ...(volume.isHollow ? [['IsHollow', 'Yes'] as const] : []),
    ]);
  }
  return writeModule('EmissionVolume = BoxEmissionVolume', [['HalfSize', writePoint(volume.box)]]);
};

export const writeParticleSpec = (spec: ParticleSpec): string[] => [
  ...writeModule('System', [
    ['Priority', 'ALWAYS_RENDER'],
    ...(spec.sheetFrames ? [['Type', 'GPU_PARTICLE'] as const] : []),
    ['ParticleName', spec.texture],
    ['Shader', spec.shader ?? 'ADDITIVE'],
    ['Lifetime', writeSpread(spec.life)],
    ['SystemLifetime', `${spec.lasts ?? 0}`],
    ['Size', writeSpread(spec.size)],
    ['BurstDelay', writeSpread(spec.every ?? 1)],
    ['BurstCount', writeSpread(spec.count ?? 1)],
    ...(spec.wait ? [['InitialDelay', writeSpread(spec.wait)] as const] : []),
    ...(spec.isOneShot ? [['IsOneShot', 'Yes'] as const] : []),
    ...(spec.isFlat ? [['IsGroundAligned', 'Yes'] as const] : []),
  ]),
  ...writeModule(
    'Color = DefaultColor',
    spec.colours.map(([red, green, blue, frame], index) => [`Color${index + 1}`, `R:${red} G:${green} B:${blue} ${frame}`]),
  ),
  ...(spec.alpha
    ? writeModule(
        'Alpha = DefaultAlpha',
        spec.alpha.map(([value, frame], index) => [`Alpha${index + 1}`, `${value} ${value} ${frame}`]),
      )
    : []),
  ...writeModule('Update = DefaultUpdate', [
    ['SizeRate', writeSpread(spec.grow ?? 0)],
    ['SizeRateDamping', writeSpread(spec.growDamping ?? 1)],
    ['AngleZ', writeSpread(spec.angle ?? [-3.14, 3.14])],
    ['AngularRateZ', writeSpread(spec.spin ?? 0)],
    ['AngularDamping', writeSpread(1)],
  ]),
  ...writeModule('Physics = DefaultPhysics', [
    ['Gravity', `${spec.gravity ?? 0}`],
    ['VelocityDamping', writeSpread(spec.drag ?? 1)],
    ['DriftVelocity', writePoint(spec.drift ?? [0, 0, 0])],
  ]),
  ...writeVelocity(spec.velocity),
  ...writeVolume(spec.volume),
  ...(spec.sheetFrames
    ? writeModule('Draw = GpuDraw', [
        ['FramesPerRow', '4'],
        ['TotalFrames', `${spec.sheetFrames}`],
        ['SpeedMultiplier', '1'],
      ])
    : writeModule('Draw = DefaultDraw', [])),
  ...(spec.isWindy
    ? writeModule('Wind = DefaultWind', [
        ['WindMotion', 'PingPong'],
        ['WindStrength', '0.4'],
        ['WindAngleChangeMin', '0.05'],
        ['WindAngleChangeMax', '0.2'],
        ['WindPingPongStartAngleMin', '0'],
        ['WindPingPongStartAngleMax', '0.8'],
        ['WindPingPongEndAngleMin', '2.5'],
        ['WindPingPongEndAngleMax', '4'],
      ])
    : []),
];
