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

export const writeDefinitionTemplate = (keyword: string, name: string): string[] => [
  `${keyword} ${name}`,
  ...(TEMPLATES[keyword.toLowerCase()] ?? []).map((line) => line.replace(/\{name\}/g, name)),
  'End',
];

export const TEMPLATE_KINDS = Object.keys(TEMPLATES);
