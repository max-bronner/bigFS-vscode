export const WATER_CHOICE_FIELDS = [
  'fxShader',
  'bumpTexture',
  'skyTexture',
  'depthColors',
  'riverTexture',
  'noiseTexture',
  'alphaEdgeTexture',
  'sparkleTexture',
  'waveTexture',
  'minimumWaterLod',
] as const;

export type WaterChoiceField = (typeof WATER_CHOICE_FIELDS)[number];

export type WaterChoices = Record<WaterChoiceField, string[]>;

const SHIPPED: WaterChoices = {
  fxShader: [
    'Wtr_Moat', 'Wtr_Arnor', 'Wtr_MoatCaveM', 'Wtr_MoatCave', 'Wtr_Argonath', 'wtr_Riv_pond', 'wtr_Riv03', 'Wtr_Celduin', 'Wtr_Gondor', 'WaterPlanePCA',
    'wtr_Riv01', 'Wtr_Ettenmoors', 'Wtr_CelduinM', 'wtr_Riv02', 'Wtr_IronHills', 'Wtr_Mirkwood', 'Wtr_MirkwoodRv', 'wtr_Riv04', 'Wtr_DolGul', 'Wtr_DolGul2',
    'Wtr_Forlindon', 'Wtr_GapOfRohan', 'Wtr_MMorgul',
  ].map((name) => `${name}.W3D`),
  bumpTexture: ['WaterRippleBump.tga', 'WaterRippleBump1.tga', 'WaterMarshBump.tga', 'WaterRippleBump3.tga', 'WaterRippleBump2.tga'],
  skyTexture: [
    'SkyEnv.tga', 'TWSkyEnv3a.tga', 'SkyEnv6.tga', 'SkyEnv4.tga', 'SkyEnv7.tga', 'SkyEnv8.tga', 'SkyEnv9.tga', 'SkyEnv3.tga', 'TSCloudWis.tga',
    'TSCloudSun.tga', 'TSStarFeld.tga',
  ],
  depthColors: ['LUTDepthTint.tga', 'WtrEnv_Celduin.tga', 'LUTDepthTint03.tga', 'LUTMirkwood.tga', 'WtrDepth_Harlindon.tga'],
  riverTexture: [
    'TWWaterEmpty.tga', 'TWWater01.tga', 'TLava_Mor01.tga', 'TWSkyEnv5.tga', 'TWSkyEnv6.tga', 'TWSkyEnv2.tga', 'TWSkyEnv3.tga', 'TSWater.tga', 'TWSkyEnv.tga',
  ],
  noiseTexture: ['Noise0000.tga', 'Noise0001.tga'],
  alphaEdgeTexture: ['TWAlphaEdge.tga', 'TWAlphaClouds01.tga', 'TLava_Mor02.tga'],
  sparkleTexture: ['WaterSurfaceBubbles.tga', 'WaterSurfaceClouds01.tga', 'WaterSurfaceBubbles01.tga'],
  waveTexture: ['wave256.tga', 'WtrWave_Whale.tga'],
  minimumWaterLod: ['Low', 'Medium', 'High', 'UltraHigh'],
};

const FILE_PATTERNS: Partial<Record<WaterChoiceField, RegExp>> = {
  fxShader: /^(wtr_(?!sky)\w+|waterplane\w*|water(caribbean|coast|corsair|fx_)\w*)\.w3d$/,
  bumpTexture: /^water\w*bump\d*\.(tga|dds)$/,
  skyTexture: /^((tw)?skyenv\w*|tscloud\w+|tsstarfeld)\.(tga|dds)$/,
  depthColors: /^(lutdepthtint\w*|lutmirkwood|wtrdepth_\w+|wtrenv_\w+)\.(tga|dds)$/,
  riverTexture: /^(twwater\w*|twskyenv\w*|tswater\w*|tlava_mor01)\.(tga|dds)$/,
  noiseTexture: /^noise\d+\.(tga|dds)$/,
  alphaEdgeTexture: /^(twalpha\w+|tlava_mor02)\.(tga|dds)$/,
  sparkleTexture: /^watersurface\w*\.(tga|dds)$/,
  waveTexture: /^(wave256|wtrwave_\w+)\.(tga|dds)$/,
};

export const isWaterAssetName = (name: string): boolean => Object.values(FILE_PATTERNS).some((pattern) => pattern.test(name));

const toMapName = (file: string): string => file.replace(/\.dds$/i, '.tga');

const toKey = (name: string): string => toMapName(name).toLowerCase();

const addChoices = (choices: WaterChoices, listNames: (field: WaterChoiceField) => readonly string[]): WaterChoices =>
  Object.fromEntries(
    WATER_CHOICE_FIELDS.map((field) => {
      const names = new Map(choices[field].map((name) => [toKey(name), name]));

      for (const name of listNames(field)) {
        if (name && !names.has(toKey(name))) {
          names.set(toKey(name), toMapName(name));
        }
      }
      return [field, [...names.values()]];
    }),
  ) as WaterChoices;

export const listWaterChoices = (files: readonly string[] = []): WaterChoices => {
  const sorted = [...files].sort();

  return addChoices(SHIPPED, (field) => sorted.filter((file) => FILE_PATTERNS[field]?.test(file.toLowerCase())));
};

export const addMapWaterChoices = (choices: WaterChoices, records: readonly object[]): WaterChoices =>
  addChoices(choices, (field) =>
    records.flatMap((record) => {
      const value = (record as Record<string, unknown>)[field];

      return typeof value === 'string' && value ? [value] : [];
    }),
  );
