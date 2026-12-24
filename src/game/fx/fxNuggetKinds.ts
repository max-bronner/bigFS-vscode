import type { FxField } from './fxField';

export interface FxNuggetKind {
  keyword: string;
  fields: readonly FxField[];
}

const MODEL_CONDITIONS = { kind: 'names', references: 'modelCondition' } as const;

export const NUGGET_ADMISSION_FIELDS: readonly FxField[] = [
  { name: 'SourceObjectFilter', kind: 'names', references: 'objectFilter' },
  { name: 'ObjectFilter', kind: 'names', references: 'objectFilter' },
  { name: 'RequiredSourceModelConditions', ...MODEL_CONDITIONS },
  { name: 'ExcludedSourceModelConditions', ...MODEL_CONDITIONS },
  { name: 'RequiredSecondaryModelConditions', ...MODEL_CONDITIONS },
  { name: 'ExcludedSecondaryModelConditions', ...MODEL_CONDITIONS },
  { name: 'StopIfNuggetPlayed', kind: 'flag', defaultValue: 'No' },
  { name: 'Weather', kind: 'enum', values: ['NORMAL', 'SNOWY'] },
];

export const FX_LIST_FIELDS: readonly FxField[] = [
  { name: 'PlayEvenIfShrouded', kind: 'flag', defaultValue: 'No' },
  { name: 'ParticleSysBone', kind: 'text' },
  { name: 'CullingInfo', kind: 'text' },
];

const ORIGIN = 'X:0 Y:0 Z:0';

export const FX_NUGGET_KINDS: readonly FxNuggetKind[] = [
  {
    keyword: 'ParticleSystem',
    fields: [
      { name: 'Name', kind: 'name', references: 'particleSystem' },
      { name: 'Count', kind: 'integer', defaultValue: '1', unit: 'count' },
      { name: 'Offset', kind: 'coord', defaultValue: ORIGIN, unit: 'worldUnits' },
      { name: 'Radius', kind: 'range', defaultValue: '0 0', unit: 'worldUnits' },
      { name: 'Height', kind: 'range', defaultValue: '0 0', unit: 'worldUnits' },
      { name: 'InitialDelay', kind: 'range', defaultValue: '0 0', unit: 'milliseconds' },
      { name: 'RotateX', kind: 'number', defaultValue: '0', unit: 'degrees' },
      { name: 'RotateY', kind: 'number', defaultValue: '0', unit: 'degrees' },
      { name: 'RotateZ', kind: 'number', defaultValue: '0', unit: 'degrees' },
      { name: 'OrientToObject', kind: 'flag', defaultValue: 'No' },
      { name: 'Ricochet', kind: 'flag', defaultValue: 'No' },
      { name: 'AttachToObject', kind: 'flag', defaultValue: 'No' },
      { name: 'AttachToBone', kind: 'name', references: 'bone' },
      { name: 'CreateAtGroundHeight', kind: 'flag', defaultValue: 'No' },
      { name: 'CreateBoneOverride', kind: 'name', references: 'bone' },
      { name: 'CreateBoneAtTarget', kind: 'flag', defaultValue: 'No' },
      { name: 'TargetBoneOverride', kind: 'name', references: 'bone' },
      { name: 'TargetCoeff', kind: 'number' },
      { name: 'SystemLife', kind: 'integer', unit: 'frames' },
      { name: 'UseTargetOffset', kind: 'flag', defaultValue: 'No' },
      { name: 'TargetOffset', kind: 'coord', defaultValue: ORIGIN, unit: 'worldUnits' },
      { name: 'SetTargetMatrix', kind: 'flag', defaultValue: 'No' },
      { name: 'OnlyIfOnLand', kind: 'flag', defaultValue: 'No' },
      { name: 'OnlyIfOnWater', kind: 'flag', defaultValue: 'No' },
    ],
  },
  {
    keyword: 'Sound',
    fields: [{ name: 'Name', kind: 'name', references: 'audioEvent' }],
  },
  {
    keyword: 'DynamicDecal',
    fields: [
      { name: 'DecalName', kind: 'name', references: 'texture' },
      { name: 'Shader', kind: 'enum', defaultValue: 'ALPHA', values: ['ALPHA', 'ADDITIVE', 'SUBTRACT'] },
      { name: 'Size', kind: 'number', defaultValue: '0', unit: 'worldUnits' },
      { name: 'Color', kind: 'color', defaultValue: 'R:0 G:0 B:0' },
      { name: 'Offset', kind: 'coordXY', defaultValue: 'X:0 Y:0', unit: 'worldUnits' },
      { name: 'OrientToObject', kind: 'flag', defaultValue: 'Yes' },
      { name: 'OpacityStart', kind: 'integer', defaultValue: '0', unit: 'colorUnits' },
      { name: 'OpacityFadeTimeOne', kind: 'number', defaultValue: '0', unit: 'milliseconds' },
      { name: 'OpacityPeak', kind: 'integer', defaultValue: '0', unit: 'colorUnits' },
      { name: 'OpacityPeakTime', kind: 'number', defaultValue: '0', unit: 'milliseconds' },
      { name: 'OpacityFadeTimeTwo', kind: 'number', defaultValue: '0', unit: 'milliseconds' },
      { name: 'OpacityEnd', kind: 'integer', defaultValue: '0', unit: 'colorUnits' },
      { name: 'StartingDelay', kind: 'number', defaultValue: '0', unit: 'milliseconds' },
      { name: 'Lifetime', kind: 'number', defaultValue: '0', unit: 'milliseconds' },
    ],
  },
  {
    keyword: 'EvaEvent',
    fields: [
      { name: 'EvaEventOwner', kind: 'name', references: 'evaEvent' },
      { name: 'EvaEventAlly', kind: 'name', references: 'evaEvent' },
      { name: 'EvaEventEnemy', kind: 'name', references: 'evaEvent' },
    ],
  },
  {
    keyword: 'TerrainScorch',
    fields: [
      {
        name: 'Type',
        kind: 'enum',
        defaultValue: 'RANDOM',
        values: [...Array.from({ length: 9 }, (_, index) => `SCORCH_${index + 1}`), 'RANDOM'],
      },
      { name: 'Radius', kind: 'number', defaultValue: '0', unit: 'worldUnits' },
      { name: 'RandomRange', kind: 'coordXY', defaultValue: 'X:0 Y:3' },
    ],
  },
  {
    keyword: 'CameraShakerVolume',
    fields: [
      { name: 'Radius', kind: 'number', defaultValue: '0', unit: 'worldUnits' },
      { name: 'Duration_Seconds', kind: 'number', defaultValue: '0', unit: 'seconds' },
      { name: 'Amplitude_Degrees', kind: 'number', defaultValue: '0', unit: 'degrees' },
    ],
  },
  {
    keyword: 'FXListAtBonePos',
    fields: [
      { name: 'FX', kind: 'name', references: 'fxList' },
      { name: 'BoneName', kind: 'name', references: 'bone' },
      { name: 'OrientToBone', kind: 'flag', defaultValue: 'Yes' },
    ],
  },
  {
    keyword: 'ViewShake',
    fields: [
      {
        name: 'Type',
        kind: 'enum',
        values: ['SUBTLE', 'NORMAL', 'STRONG', 'SEVERE', 'CINE_EXTREME', 'CINE_INSANE'],
      },
    ],
  },
  {
    keyword: 'BuffNugget',
    fields: [
      { name: 'BuffType', kind: 'text' },
      { name: 'IsComplexBuff', kind: 'flag', defaultValue: 'No' },
      { name: 'BuffThingTemplate', kind: 'name', references: 'object' },
      { name: 'BuffOrcTemplate', kind: 'name', references: 'object' },
      { name: 'BuffInfantryTemplate', kind: 'name', references: 'object' },
      { name: 'BuffCavalryTemplate', kind: 'name', references: 'object' },
      { name: 'BuffTrollTemplate', kind: 'name', references: 'object' },
      { name: 'BuffMumakilTemplate', kind: 'name', references: 'object' },
      { name: 'BuffShipTemplate', kind: 'name', references: 'object' },
      { name: 'BuffMonsterTemplate', kind: 'name', references: 'object' },
      { name: 'BuffLifeTime', kind: 'integer', defaultValue: '0', unit: 'milliseconds' },
      { name: 'Extrusion', kind: 'number' },
      { name: 'Color', kind: 'color' },
    ],
  },
  {
    keyword: 'TintDrawable',
    fields: [
      { name: 'Color', kind: 'color' },
      { name: 'PreColorTime', kind: 'integer' },
      { name: 'PostColorTime', kind: 'integer' },
      { name: 'SustainedColorTime', kind: 'integer' },
      { name: 'Frequency', kind: 'number' },
      { name: 'Amplitude', kind: 'number' },
    ],
  },
  {
    keyword: 'LightPulse',
    fields: [
      { name: 'Color', kind: 'color' },
      { name: 'Radius', kind: 'number', unit: 'worldUnits' },
      { name: 'RadiusAsPercentOfObjectSize', kind: 'number', unit: 'percent' },
      { name: 'IncreaseTime', kind: 'integer', unit: 'milliseconds' },
      { name: 'DecreaseTime', kind: 'integer', unit: 'milliseconds' },
    ],
  },
  {
    keyword: 'AttachedModel',
    fields: [
      { name: 'Modelname', kind: 'name', references: 'model' },
      { name: 'RandomlyRotate', kind: 'flag', defaultValue: 'No' },
      { name: 'ExpireTimer', kind: 'integer' },
    ],
  },
  {
    keyword: 'Tracer',
    fields: [
      { name: 'TracerName', kind: 'name', references: 'object' },
      { name: 'BoneName', kind: 'name', references: 'bone' },
      { name: 'Speed', kind: 'number' },
      { name: 'DecayAt', kind: 'number' },
      { name: 'Length', kind: 'number', unit: 'worldUnits' },
      { name: 'Width', kind: 'number', unit: 'worldUnits' },
      { name: 'Color', kind: 'color' },
      { name: 'Probability', kind: 'number' },
    ],
  },
  {
    keyword: 'RayEffect',
    fields: [
      { name: 'Name', kind: 'name', references: 'object' },
      { name: 'PrimaryOffset', kind: 'coord', defaultValue: ORIGIN, unit: 'worldUnits' },
      { name: 'SecondaryOffset', kind: 'coord', defaultValue: ORIGIN, unit: 'worldUnits' },
    ],
  },
  {
    keyword: 'Laser',
    fields: [
      { name: 'LaserName', kind: 'name', references: 'object' },
      { name: 'LaserBackwards', kind: 'flag', defaultValue: 'No' },
      { name: 'TargetPositionOffsetFallback', kind: 'coord', unit: 'worldUnits' },
    ],
  },
  {
    keyword: 'FXParticleSysBoneNugget',
    fields: [{ name: 'ParticleSysBone', kind: 'text' }],
  },
];

export const findNuggetKind = (keyword: string): FxNuggetKind | undefined =>
  FX_NUGGET_KINDS.find(
    (kind) => kind.keyword.toLowerCase() === keyword.toLowerCase(),
  );
