const TEMPLATES: Record<string, readonly string[]> = {
  weapon: [
    '  AttackRange = 100',
    '  DelayBetweenShots = 1000',
    '  DamageNugget',
    '    Damage = 10',
    '    Radius = 0.0',
    '    DamageType = SLASH',
    '    DeathType = NORMAL',
    '  End',
  ],
  armor: ['  Armor = DEFAULT 100%'],
  upgrade: ['  DisplayName = UPGRADE:{name}', '  Type = OBJECT', '  BuildCost = 100', '  BuildTime = 10.0'],
  commandbutton: ['  Command = STOP', '  TextLabel = CONTROLBAR:{name}', '  ButtonImage = {name}_Image'],
  fxparticlesystem: [
    '  System',
    '    Priority = ALWAYS_RENDER',
    '    Shader = ALPHA',
    '    Lifetime = 1000 1000',
    '    SystemLifetime = 1',
    '    Size = 5 5',
    '    BurstCount = 1 1',
    '  End',
    '  Color = DefaultColor',
    '    Color1 = R:255 G:255 B:255 0',
    '  End',
    '  Draw = DefaultDraw',
    '  End',
  ],
  objectcreationlist: ['  CreateObject', '    Count = 1', '    Disposition = LIKE_EXISTING', '  End'],
  specialpower: ['  Enum = SPECIAL_GENERAL_TARGETLESS', '  ReloadTime = 30000'],
  locomotor: ['  Surfaces = GROUND', '  Speed = 40', '  Appearance = TWO_LEGS'],
  object: [
    '  Side = Men',
    '  EditorSorting = UNIT',
    '  KindOf = SELECTABLE CAN_ATTACK INFANTRY',
    '  Body = ActiveBody ModuleTag_Body',
    '    MaxHealth = 100',
    '  End',
    '  Draw = W3DScriptedModelDraw ModuleTag_Draw',
    '  End',
  ],
  science: ['  PrerequisiteSciences = None', '  SciencePurchasePointCost = 1', '  IsGrantable = Yes'],
  cratedata: ['  CreationChance = 1.0'],
  modifierlist: ['  Category = BUFF', '  Modifier = ARMOR 50%', '  Duration = 3000'],
};

const LIGHT_OBJECT = [
  '  EditorSorting = EMITTERS',
  '  Draw = W3DScriptedModelDraw ModuleTag_01',
  '    DefaultModelConditionState',
  '      Model = {model}',
  '    End',
  '  End',
  '  Draw = W3DLightDraw ModuleTag_02',
  '    Ambient = R:0 G:0 B:0',
  '    Diffuse = R:255 G:100 B:30',
  '    Specular = R:0 G:0 B:0',
  '    Radius = 100',
  '    Intensity = 2.0',
  '    FlickerAmplitude = 0.5',
  '    FlickerFrequency = 2.0',
  '    PulseAmplitude = 0.0',
  '    PulseFrequency = 0.0',
  '  End',
];

export const LIGHT_LOCATOR_MODEL = 'LightLocator';

export const writeLightObjectTemplate = (name: string, model = LIGHT_LOCATOR_MODEL): string[] => [
  `Object ${name}`,
  ...LIGHT_OBJECT.map((line) => line.replace(/\{model\}/g, model)),
  'End',
];

export const writeDefinitionTemplate = (keyword: string, name: string): string[] => [
  `${keyword} ${name}`,
  ...(TEMPLATES[keyword.toLowerCase()] ?? []).map((line) => line.replace(/\{name\}/g, name)),
  'End',
];

export const TEMPLATE_KINDS = Object.keys(TEMPLATES);
