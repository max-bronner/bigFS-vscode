import type { FxField } from './fxField';

export interface FxModuleKind {
  name?: string;
  fields: readonly FxField[];
}

export interface FxModuleSlot {
  slot: string;
  kinds: readonly FxModuleKind[];
}

const ZERO = '0 0';
const ONE = '1 1';
const ORIGIN = 'X:0 Y:0 Z:0';

const COLOR_KEYS: FxField[] = Array.from({ length: 8 }, (_, index) => ({
  name: `Color${index + 1}`,
  kind: 'colorKey',
}));
const ALPHA_KEYS: FxField[] = Array.from({ length: 8 }, (_, index) => ({
  name: `Alpha${index + 1}`,
  kind: 'alphaKey',
}));

const ROTATION_FIELDS: FxField[] = [
  { name: 'AngleZ', kind: 'range', defaultValue: ZERO, unit: 'radians' },
  { name: 'AngularRateZ', kind: 'range', defaultValue: ZERO, unit: 'radiansPerFrame' },
  { name: 'AngularDamping', kind: 'range', defaultValue: ONE, unit: 'multiplierPerFrame' },
  {
    name: 'Rotation',
    kind: 'enum',
    defaultValue: 'ROTATION_OFF',
    values: ['ROTATION_OFF', 'ROTATE_X', 'ROTATE_Y', 'ROTATE_Z', 'ROTATE_V'],
  },
];

const axisFields = (prefix: string, field: Omit<FxField, 'name'>): FxField[] =>
  ['X', 'Y', 'Z'].map((axis) => ({ ...field, name: `${prefix}${axis}` }));

const MODEL_NAME: FxField = { name: 'ModelName', kind: 'name', references: 'model' };

const RENDER_OBJECT_SHADERS = [
  'NONE',
  'ADDITIVE',
  'ADDITIVE_ALPHA_TEST',
  'ALPHA',
  'ALPHA_TEST',
  'MULTIPLY',
  'ADDITIVE_NO_DEPTH_TEST',
  'ALPHA_NO_DEPTH_TEST',
  'W3D_DIFFUSE',
  'W3D_ALPHA',
  'W3D_EMISSIVE',
];

const renderObjectGroup = (group: number): FxField[] => [
  { name: `RenderGroup${group}`, kind: 'text' },
  { name: `NumObjects${group}`, kind: 'integer', unit: 'count' },
  { name: `Percent${group}`, kind: 'number' },
  { name: `Shader${group}`, kind: 'enum', values: RENDER_OBJECT_SHADERS },
];

const HOLLOW: FxField = { name: 'IsHollow', kind: 'flag', defaultValue: 'No' };

const lightningWaves = (): FxField[] =>
  [1, 2, 3].flatMap((wave) => [
    { name: `Amplitude${wave}`, kind: 'range', defaultValue: ZERO, unit: 'worldUnits' } as const,
    { name: `Frequency${wave}`, kind: 'range', defaultValue: ZERO, unit: 'radians' } as const,
    { name: `Phase${wave}`, kind: 'range', defaultValue: ZERO, unit: 'radians' } as const,
  ]);

const minMaxFields = (prefix: string, field: Omit<FxField, 'name'>): FxField[] => [
  { ...field, name: `${prefix}Min`, highField: `${prefix}Max` },
  { ...field, name: `${prefix}Max` },
];

export const PARTICLE_MODULE_SLOTS: readonly FxModuleSlot[] = [
  {
    slot: 'System',
    kinds: [
      {
        fields: [
          {
            name: 'Priority',
            kind: 'enum',
            defaultValue: 'NONE',
            values: [
              'ALWAYS_RENDER',
              'VERY_LOW_OR_ABOVE',
              'LOW_OR_ABOVE',
              'MEDIUM_OR_ABOVE',
              'HIGH_OR_ABOVE',
              'ULTRA_HIGH_ONLY',
              'NONE',
            ],
          },
          { name: 'IsOneShot', kind: 'flag', defaultValue: 'No' },
          {
            name: 'Shader',
            kind: 'enum',
            defaultValue: 'ADDITIVE',
            values: ['ADDITIVE', 'ALPHA', 'ALPHA_TEST', 'MULTIPLY', 'W3D_EMISSIVE', 'W3D_ALPHA', 'W3D_DIFFUSE'],
          },
          {
            name: 'Type',
            kind: 'enum',
            defaultValue: 'PARTICLE',
            values: ['PARTICLE', 'DRAWABLE', 'STREAK', 'VOLUME_PARTICLE', 'SMUDGE', 'GPU_PARTICLE', 'GPU_TERRAINFIRE'],
          },
          { name: 'ParticleName', kind: 'name', references: 'texture' },
          { name: 'Lifetime', kind: 'range', defaultValue: ZERO, unit: 'frames' },
          { name: 'SystemLifetime', kind: 'integer', defaultValue: '0', unit: 'frames' },
          { name: 'SortLevel', kind: 'integer' },
          { name: 'Size', kind: 'range', defaultValue: ZERO, unit: 'worldUnits' },
          { name: 'StartSizeRate', kind: 'range', defaultValue: ZERO, unit: 'worldUnits' },
          { name: 'BurstDelay', kind: 'range', defaultValue: ZERO, unit: 'frames' },
          { name: 'BurstCount', kind: 'range', defaultValue: ZERO, unit: 'count' },
          { name: 'InitialDelay', kind: 'range', defaultValue: ZERO, unit: 'frames' },
          { name: 'IsGroundAligned', kind: 'flag', defaultValue: 'No' },
          { name: 'IsEmitAboveGroundOnly', kind: 'flag', defaultValue: 'No' },
          { name: 'IsParticleUpTowardsEmitter', kind: 'flag', defaultValue: 'No' },
          { name: 'UseMaximumHeight', kind: 'flag', defaultValue: 'No' },
          { name: 'ShroudEmitter', kind: 'flag', defaultValue: 'No' },
          { name: 'SlaveSystem', kind: 'name', references: 'particleSystem' },
          { name: 'SlavePosOffset', kind: 'coord', defaultValue: ORIGIN, unit: 'worldUnits' },
          { name: 'PerParticleAttachedSystem', kind: 'name', references: 'particleSystem' },
        ],
      },
    ],
  },
  {
    slot: 'Color',
    kinds: [
      {
        name: 'DefaultColor',
        fields: [
          ...COLOR_KEYS,
          { name: 'ColorScale', kind: 'range', defaultValue: ZERO, unit: 'colorUnits' },
        ],
      },
    ],
  },
  { slot: 'Alpha', kinds: [{ name: 'DefaultAlpha', fields: ALPHA_KEYS }] },
  {
    slot: 'Update',
    kinds: [
      {
        name: 'DefaultUpdate',
        fields: [
          { name: 'SizeRate', kind: 'range', defaultValue: ZERO, unit: 'worldUnitsPerFrame' },
          { name: 'SizeRateDamping', kind: 'range', defaultValue: ONE, unit: 'multiplierPerFrame' },
          ...ROTATION_FIELDS,
          { name: 'AngleXY', kind: 'range', defaultValue: ZERO, unit: 'radians' },
          { name: 'AngularRateXY', kind: 'range', defaultValue: ZERO, unit: 'radiansPerFrame' },
          { name: 'AngularDampingXY', kind: 'range', defaultValue: ONE, unit: 'multiplierPerFrame' },
        ],
      },
      {
        name: 'RenderObjectUpdate',
        fields: [
          ...axisFields('StartSize', { kind: 'range', defaultValue: ZERO, unit: 'worldUnits' }),
          ...axisFields('SizeRate', { kind: 'range', defaultValue: ZERO, unit: 'worldUnitsPerFrame' }),
          ...axisFields('SizeDamping', { kind: 'range', defaultValue: ONE, unit: 'multiplierPerFrame' }),
          ...ROTATION_FIELDS,
        ],
      },
    ],
  },
  {
    slot: 'Physics',
    kinds: [
      {
        name: 'DefaultPhysics',
        fields: [
          { name: 'Gravity', kind: 'number', defaultValue: '0', unit: 'worldUnitsPerFrame' },
          { name: 'DriftVelocity', kind: 'coord', defaultValue: ORIGIN, unit: 'worldUnitsPerFrame' },
          { name: 'VelocityDamping', kind: 'range', defaultValue: ZERO, unit: 'multiplierPerFrame' },
          { name: 'Swirly', kind: 'flag', defaultValue: 'No' },
          { name: 'ParticlesAttachToBone', kind: 'flag', defaultValue: 'No' },
        ],
      },
    ],
  },
  {
    slot: 'EmissionVelocity',
    kinds: [
      {
        name: 'OrthoEmissionVelocity',
        fields: ['X', 'Y', 'Z'].map((axis) => ({
          name: axis,
          kind: 'range',
          defaultValue: ZERO,
          unit: 'worldUnitsPerFrame',
        })),
      },
      {
        name: 'OutwardEmissionVelocity',
        fields: [
          { name: 'Speed', kind: 'range', defaultValue: ZERO, unit: 'worldUnitsPerFrame' },
          { name: 'OtherSpeed', kind: 'range', defaultValue: ZERO, unit: 'worldUnitsPerFrame' },
        ],
      },
      {
        name: 'CylindricalEmissionVelocity',
        fields: [
          { name: 'Radial', kind: 'range', defaultValue: ZERO, unit: 'worldUnitsPerFrame' },
          { name: 'Normal', kind: 'range', defaultValue: ZERO, unit: 'worldUnitsPerFrame' },
        ],
      },
      {
        name: 'SphericalEmissionVelocity',
        fields: [{ name: 'Speed', kind: 'range', defaultValue: ZERO, unit: 'worldUnitsPerFrame' }],
      },
      {
        name: 'HemisphericalEmissionVelocity',
        fields: [{ name: 'Speed', kind: 'range', defaultValue: ZERO, unit: 'worldUnitsPerFrame' }],
      },
    ],
  },
  {
    slot: 'EmissionVolume',
    kinds: [
      {
        name: 'CylinderEmissionVolume',
        fields: [
          { name: 'Radius', kind: 'number', defaultValue: '0', unit: 'worldUnits' },
          { name: 'Length', kind: 'number', defaultValue: '0', unit: 'worldUnits' },
          { name: 'Offset', kind: 'coord', defaultValue: ORIGIN, unit: 'worldUnits' },
          { name: 'RadiusRate', kind: 'number', defaultValue: '0', unit: 'worldUnitsPerFrame' },
          HOLLOW,
        ],
      },
      {
        name: 'LineEmissionVolume',
        fields: [
          { name: 'StartPoint', kind: 'coord', defaultValue: ORIGIN, unit: 'worldUnits' },
          { name: 'EndPoint', kind: 'coord', defaultValue: ORIGIN, unit: 'worldUnits' },
          HOLLOW,
        ],
      },
      { name: 'PointEmissionVolume', fields: [HOLLOW] },
      {
        name: 'SphereEmissionVolume',
        fields: [{ name: 'Radius', kind: 'number', defaultValue: '0', unit: 'worldUnits' }, HOLLOW],
      },
      {
        name: 'BoxEmissionVolume',
        fields: [{ name: 'HalfSize', kind: 'coord', defaultValue: ORIGIN, unit: 'worldUnits' }, HOLLOW],
      },
      {
        name: 'LightningEmission',
        fields: [
          { name: 'StartPoint', kind: 'coord', defaultValue: ORIGIN, unit: 'worldUnits' },
          { name: 'EndPoint', kind: 'coord', defaultValue: ORIGIN, unit: 'worldUnits' },
          ...lightningWaves(),
        ],
      },
      {
        name: 'TerrainFireEmission',
        fields: [
          { name: 'CellEmissionChance', kind: 'number', defaultValue: '0' },
          { name: 'Xoffset', kind: 'range', defaultValue: ZERO, unit: 'worldUnits' },
          { name: 'Yoffset', kind: 'range', defaultValue: ZERO, unit: 'worldUnits' },
          { name: 'Zoffset', kind: 'range', defaultValue: ZERO, unit: 'worldUnits' },
        ],
      },
    ],
  },
  {
    slot: 'Draw',
    kinds: [
      { name: 'DefaultDraw', fields: [] },
      {
        name: 'RenderObjectDraw',
        fields: [
          { name: 'MultiRenderObjects', kind: 'flag', defaultValue: 'No' },
          ...[1, 2, 3].flatMap(renderObjectGroup),
          { name: 'SinkOnTerrainCollision', kind: 'flag', defaultValue: 'No' },
          { name: 'SinkRate', kind: 'number' },
          MODEL_NAME,
        ],
      },
      {
        name: 'GpuDraw',
        fields: [
          { name: 'TotalFrames', kind: 'integer', unit: 'count' },
          { name: 'FramesPerRow', kind: 'integer', unit: 'count' },
          { name: 'SpeedMultiplier', kind: 'number', defaultValue: '1' },
          { name: 'DetailTexture', kind: 'name', references: 'texture' },
          MODEL_NAME,
        ],
      },
      {
        name: 'LightningDraw',
        fields: [
          ...axisFields('Offset', { kind: 'range', defaultValue: ZERO, unit: 'worldUnits' }),
          { name: 'MultiChance', kind: 'number' },
          { name: 'TileTexture', kind: 'flag', defaultValue: 'No' },
          MODEL_NAME,
        ],
      },
      { name: 'StreakDraw', fields: [] },
      { name: 'ButterflyDraw', fields: [] },
      { name: 'QuadDraw', fields: [] },
    ],
  },
  {
    slot: 'Wind',
    kinds: [
      {
        name: 'DefaultWind',
        fields: [
          { name: 'WindMotion', kind: 'enum', defaultValue: 'Unused', values: ['Unused', 'PingPong', 'Circular'] },
          { name: 'WindStrength', kind: 'number', defaultValue: '2' },
          { name: 'WindFullStrengthDist', kind: 'number', defaultValue: '75', unit: 'worldUnits' },
          { name: 'WindZeroStrengthDist', kind: 'number', defaultValue: '200', unit: 'worldUnits' },
          ...minMaxFields('WindAngleChange', { kind: 'number', defaultValue: '0', unit: 'radiansPerFrame' }),
          ...minMaxFields('WindPingPongStartAngle', { kind: 'number', defaultValue: '0', unit: 'radians' }),
          ...minMaxFields('WindPingPongEndAngle', { kind: 'number', defaultValue: '0', unit: 'radians' }),
          { name: 'TurbulenceAmplitude', kind: 'number' },
          { name: 'TurbulenceFrequency', kind: 'number' },
        ],
      },
    ],
  },
  {
    slot: 'Event',
    kinds: [
      {
        name: 'TerrainCollision',
        fields: [
          { name: 'EventFX', kind: 'name', references: 'fxList' },
          { name: 'HeightOffset', kind: 'range', defaultValue: ZERO, unit: 'worldUnits' },
          { name: 'KillAfterEvent', kind: 'flag', defaultValue: 'No' },
          { name: 'OrientFXToTerrain', kind: 'flag', defaultValue: 'No' },
          { name: 'PerParticle', kind: 'flag', defaultValue: 'No' },
        ],
      },
    ],
  },
  {
    slot: 'Emitter',
    kinds: [
      {
        name: 'DefaultEmitter',
        fields: [
          { name: 'VolumeType', kind: 'enum', defaultValue: 'POINT', values: ['POINT', 'LINE', 'BOX', 'SPHERE', 'CYLINDER'] },
          { name: 'VolLineStart', kind: 'coord', defaultValue: ORIGIN, unit: 'worldUnits' },
          { name: 'VolLineEnd', kind: 'coord', defaultValue: ORIGIN, unit: 'worldUnits' },
          { name: 'VolBoxHalfSize', kind: 'coord', defaultValue: ORIGIN, unit: 'worldUnits' },
          { name: 'VolSphereRadius', kind: 'number', defaultValue: '0', unit: 'worldUnits' },
          { name: 'VolCylinderRadius', kind: 'number', defaultValue: '0', unit: 'worldUnits' },
          { name: 'VolCylinderLength', kind: 'number', defaultValue: '0', unit: 'worldUnits' },
          HOLLOW,
          {
            name: 'VelocityType',
            kind: 'enum',
            defaultValue: 'ORTHO',
            values: ['ORTHO', 'SPHERICAL', 'HEMISPHERICAL', 'CYLINDRICAL', 'OUTWARD'],
          },
          ...axisFields('VelOrtho', { kind: 'range', defaultValue: ZERO, unit: 'worldUnitsPerFrame' }),
          { name: 'VelSpherical', kind: 'range', defaultValue: ZERO, unit: 'worldUnitsPerFrame' },
          { name: 'VelHemispherical', kind: 'range', defaultValue: ZERO, unit: 'worldUnitsPerFrame' },
          { name: 'VelCylindricalRadial', kind: 'range', defaultValue: ZERO, unit: 'worldUnitsPerFrame' },
          { name: 'VelCylindricalNormal', kind: 'range', defaultValue: ZERO, unit: 'worldUnitsPerFrame' },
          { name: 'VelOutward', kind: 'range', defaultValue: ZERO, unit: 'worldUnitsPerFrame' },
          { name: 'VelOutwardOther', kind: 'range', defaultValue: ZERO, unit: 'worldUnitsPerFrame' },
        ],
      },
    ],
  },
];

export const findModuleSlot = (slot: string): FxModuleSlot | undefined =>
  PARTICLE_MODULE_SLOTS.find(
    (each) => each.slot.toLowerCase() === slot.toLowerCase(),
  );

export const findModuleKind = (
  slot: string,
  kind: string | undefined,
): FxModuleKind | undefined =>
  findModuleSlot(slot)?.kinds.find(
    (each) => each.name?.toLowerCase() === kind?.toLowerCase(),
  );
