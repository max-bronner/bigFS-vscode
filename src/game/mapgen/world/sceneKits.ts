export interface WallPiece {
  template: string;
  length: number;
  axis: 'x' | 'y';
}

export interface RuinKit {
  walls: readonly WallPiece[];
  columns: readonly string[];
  blocks: readonly string[];
  rubble: readonly string[];
  buildings: readonly string[];
  statues: readonly string[];
}

export interface FarmKit {
  houses: readonly string[];
  goods: readonly string[];
  animals: readonly string[];
  field?: FieldKit;
}

export interface CropKit {
  textures: readonly string[];
  plants: readonly string[];
  spacing: number;
  fill: number;
}

export interface FieldKit {
  crops: readonly CropKit[];
  fence: string;
  stacks: readonly string[];
}

export interface CampKit {
  tents: readonly string[];
  stakes: readonly string[];
  fires: readonly string[];
  goods: readonly string[];
}

export interface HerdKit {
  templates: readonly string[];
  size: readonly [number, number];
}

const number = (name: string, numbers: readonly number[], suffix = ''): string[] => numbers.map((each) => `${name}${String(each).padStart(2, '0')}${suffix}`);

const wall = (template: string, length: number, axis: 'x' | 'y'): WallPiece => ({ template, length, axis });

const RUBBLE_SPREADS = number('OsgiliathRubble', [1, 2, 3, 4]);
const SNOWY_RUBBLE_SPREADS = number('OsgiliathRubble', [1, 2, 3, 4], 'Snow');

export const RUIN_KITS = {
  gondor: {
    walls: [
      wall('OsgiliathRuin05', 67, 'x'),
      wall('OsgiliathRuin08', 50, 'x'),
      wall('OsgiliathRuin14', 64, 'x'),
      wall('OsgiliathRuin16', 68, 'x'),
      wall('OsgiliathRuin18', 69, 'x'),
      wall('OsgiliathRuin19', 69, 'x'),
      wall('OsgiliathRuin20', 62, 'x'),
      wall('OsgiliathRuin23', 37, 'x'),
      wall('OsgiliathRuin24', 63, 'x'),
    ],
    columns: ['OsgiliathPillar01', 'OsgiliathPillar02', 'OsgiliathRuin06', 'OsgiliathRuin12', 'OsgiliathRuin22', 'TombColumn01', 'TombColumn02'],
    blocks: ['OsgiliathRuin03', 'OsgiliathRuin07', 'OsgiliathRuin21', 'OsgiliathStairs01', 'OsgiliathStairs02', 'OsgiliathStairs03'],
    rubble: [...RUBBLE_SPREADS, 'OsgiliathStatue04'],
    buildings: number('OsgiliathRuin', [1, 2, 4, 9, 10, 11, 13, 15]),
    statues: number('OsgiliathStatue', [1, 2, 3]),
  },
  ithilien: {
    walls: [
      wall('GondorBuildingIthilien01', 54, 'y'),
      wall('GondorBuildingIthilien04', 52, 'y'),
      wall('GondorBuildingIthilien06', 72, 'y'),
      wall('GondorBuildingIthilien13', 44, 'y'),
      wall('GondorBuildingIthilien14', 38, 'y'),
      wall('GondorBuildingIthilien15', 62, 'y'),
      wall('GondorBuildingIthilien16', 60, 'y'),
      wall('GondorBuildingIthilien19', 78, 'y'),
      wall('GondorBuildingIthilien21', 78, 'y'),
      wall('GondorBuildingIthilien29', 64, 'y'),
    ],
    columns: number('GondorBuildingIthilien', [8, 9, 12, 17, 20, 26, 28, 30, 31]),
    blocks: number('GondorBuildingIthilien', [2, 3, 7, 23, 32, 46, 47, 48]),
    rubble: RUBBLE_SPREADS,
    buildings: [],
    statues: ['OsgiliathStatue02', 'GondorBuildingIthilien45'],
  },
  gondorSnow: {
    walls: [wall('OsgiliathRuin05Snow', 67, 'x'), wall('OsgiliathRuin08Snow', 50, 'x'), wall('OsgiliathRuin14Snow', 64, 'x'), wall('OsgiliathRuin16Snow', 68, 'x'), wall('OsgiliathRuin20Snow', 62, 'x'), wall('OsgiliathRuin23Snow', 37, 'x'), wall('OsgiliathRuin24Snow', 63, 'x')],
    columns: ['OsgiliathPillar01Snow', 'OsgiliathPillar02Snow', 'OsgiliathRuin06Snow', 'OsgiliathRuin12Snow', 'OsgiliathRuin22Snow'],
    blocks: ['OsgiliathRuin03Snow', 'OsgiliathRuin07Snow', 'OsgiliathRuin21Snow'],
    rubble: SNOWY_RUBBLE_SPREADS,
    buildings: number('OsgiliathRuin', [1, 2, 4, 9, 10, 11, 13, 15], 'Snow'),
    statues: ['SnowyStatue01', 'SnowyStatue02', 'SnowyStatue03'],
  },
  amonHen: {
    walls: [],
    columns: ['GondorAmonHenC1', 'GondorAmonHenC2', 'GondorAmonHenC3', 'GondorAmonHenC4', 'GondorAmonHenC5'],
    blocks: ['GondorAmonHenR1', 'GondorAmonHenR2', 'GondorAmonHenR3', 'GondorAmonHenS1', 'GondorAmonHenS2'],
    rubble: RUBBLE_SPREADS,
    buildings: [],
    statues: ['GondorAmonHenS3', 'GondorAmonHenS4', 'GondorAmonHenS5', 'OsgiliathStatue02'],
  },
  harlindon: {
    walls: [wall('HarlindonRuin09', 133, 'y'), wall('HarlindonRuin10', 177, 'y'), wall('HarlindonRuin11', 173, 'y'), wall('HarlindonRuin12', 171, 'y')],
    columns: ['OsgiliathPillar01', 'OsgiliathPillar02', 'LothlorienStatue01', 'GondorAmonHenC1', 'GondorAmonHenC4'],
    blocks: ['HarlindonRuin07', 'HarlindonRuin08', 'HarlindonRuin13', 'GondorAmonHenR1', 'GondorAmonHenR2'],
    rubble: RUBBLE_SPREADS,
    buildings: number('HarlindonRuin', [1, 2, 3, 5, 14, 15, 16, 18, 19]),
    statues: ['LothlorienStatue01', 'LothlorienStatue02'],
  },
  dwarven: {
    walls: [wall('DwarvishRuinSnow01', 62, 'y'), wall('DwarvishRuinSnow02', 59, 'x'), wall('DwarvishRuinSnow03', 90, 'x'), wall('DwarvishRuinSnow07', 48, 'y')],
    columns: ['DwarvishRuinSnow05', 'DwarvishRuinSnow06', 'OsgiliathPillar01Snow', 'OsgiliathRuin12Snow'],
    blocks: ['DwarvishRuinSnow04', 'OsgiliathRuin07Snow', 'OsgiliathRuin21Snow'],
    rubble: SNOWY_RUBBLE_SPREADS,
    buildings: [],
    statues: ['DwarvenStatue'],
  },
  elvenSnow: {
    walls: [],
    columns: ['OsgiliathRuin22Snow', 'OsgiliathPillar02Snow', 'OsgiliathRuin06Snow', 'OsgiliathRuin12Snow'],
    blocks: ['ElvenRuinSnowy01', 'ElvenRuinSnowy02', 'ElvenRuinSnowy03', 'OsgiliathRuin21Snow'],
    rubble: SNOWY_RUBBLE_SPREADS,
    buildings: [],
    statues: ['SnowyStatue01', 'SnowyStatue03'],
  },
  weathertop: {
    walls: [wall('WeathertopRuin01', 70, 'y'), wall('WeathertopRuin02', 80, 'y'), wall('WeathertopRuin03', 66, 'y'), wall('WeathertopRuin04', 124, 'y'), wall('WeathertopWall01', 52, 'y'), wall('WeathertopWall02', 45, 'y'), wall('WeathertopWall03', 124, 'y')],
    columns: ['WeathertopColumn01', 'WeathertopColumn02', 'WeathertopColumn03', 'WeathertopColumn04', 'WeathertopStatue01'],
    blocks: ['WeathertopWall04', 'WeathertopStatue03', 'GondorAmonHenR1', 'GondorAmonHenR2'],
    rubble: RUBBLE_SPREADS,
    buildings: [],
    statues: ['WeathertopStatue02', 'WeathertopTrollStatues'],
  },
  rohan: { walls: [], columns: ['RohanFenceRuin01', 'RohanFenceRuin02'], blocks: number('RohanRuin', [1, 2, 3]), rubble: number('PelennorFieldsBattleDebris', [1, 3, 5, 6, 8, 9]), buildings: [], statues: [] },
  morgul: {
    walls: [],
    columns: ['MMBMMRuin2', 'MMBMMRuin3', 'MMBMMRuin4', 'MMBMMRuin7'],
    blocks: ['MMBMMRuin1', 'MMBMMRuin5', 'MMBMMRuin6', 'MMBMMRuin8'],
    rubble: ['MinasMorgulRubble01', 'MinasMorgulRubble02'],
    buildings: [],
    statues: ['MBMMStatue1'],
  },
} as const satisfies Record<string, RuinKit>;

export const STANDING_ROCKS: readonly string[] = ['RockGrey09', 'RockGrey10', 'RockGrey11', 'DarkRockGrey09', 'DarkRockGrey10', 'RockColumn01', 'RockColumn04'];

export const LEANING_TREE = { template: 'TreeLean', lean: (95 * Math.PI) / 180 };

export const MASSIVE_TREES = /^(TreeMirkwood0[1-5]|TreeLothlorien(0[12]|09|1[0-2])|LothlorienTreeHouse|TreeF0\d|TreeForlindon|TreeHarlindon0[123]|TreeGladdenFields|TreeOldForest|TreeShire01|PTree2[45])/i;

export const STANDING_STONES: readonly string[] = ['GBWTOPColumn1', 'GBWTOPColumn2', 'GBWTOPColumn3', 'GBWTOPColumn4'];
export const TOMBS = { tomb: 'PMTomb01', headstone: 'Tombstones01', posts: ['TombColumn01', 'TombColumn04'] } as const;

const RAIL_FENCE = 'ShireFence01';

const vegetables = (textures: readonly string[]): CropKit => ({ textures, plants: number('PTFramvg', [1, 2, 3, 4, 5, 6, 7, 8]), spacing: 27, fill: 0.8 });
const CORN: CropKit = { textures: ['DirtShire10', 'DirtShire07'], plants: ['CornStalk'], spacing: 17, fill: 0.92 };
const PLOUGHED: CropKit = { textures: ['DirtShire07'], plants: [], spacing: 0, fill: 0 };

const SHIRE_FIELD: FieldKit = {
  crops: [vegetables(['DirtShire08', 'DirtShire10']), vegetables(['DirtShire10', 'DirtShire08']), CORN, PLOUGHED],
  fence: RAIL_FENCE,
  stacks: ['CropPile', 'CropBundle3', 'Haystack'],
};

export const FIELD_TEXTURES: readonly string[] = [...new Set(SHIRE_FIELD.crops.flatMap(({ textures }) => textures))];

export const FARM_KITS = {
  gondor: {
    houses: number('GondorBuildingGenericNew', [1, 2, 3, 5, 6, 7, 8]),
    goods: [...number('IthilienSupplies', [1, 2, 3, 4, 5]), 'Cart01', 'Barrel', 'Table01', 'Bench01', 'Haystack', 'WoodBeams02'],
    animals: ['Chicken', 'Cow', 'HorseGrazing4', 'Dog1'],
  },
  rohan: {
    houses: number('RohanHouse', [1, 2, 3, 4, 5]),
    goods: ['Haystack', 'CropBundle', 'CropBundle2', 'CropBundle3', 'FeedingTroughs', 'WoodBeams02', 'LogBlock01', 'WineVat', 'Barrel02', 'IthilienSupplies03'],
    animals: ['Sheep', 'Pig', 'GoatMale', 'Cow', 'Chicken', 'HorseGrazing3'],
  },
  shire: { houses: number('CBHobbitBldg', [1, 2]), goods: ['CropPile', 'Barrel02', 'BarrelKeg', 'FeedingTroughs', 'WoodBeams02', 'Stool01', 'Table01', 'CropBundle'], animals: ['Chicken', 'Pig', 'Cow'], field: SHIRE_FIELD },
  dunland: { houses: ['WildmenBuildingHouse', 'WildmenBuildingHouse2', 'WildmenBuildingHouse3'], goods: ['LogBlock01', 'LogBlock02', 'Haystack', 'Bag', 'Cauldron', 'FireCampfireNight'], animals: ['Dog', 'GoatMale', 'Chicken'] },
  dale: { houses: number('LBhouses_', [1, 5, 6, 9, 11, 12]), goods: ['Celduin_Barrel01', 'Barrel02', 'IthilienSupplies01', 'IthilienSupplies03', 'Table01', 'Bench02', 'Cart01'], animals: ['Chicken', 'Dog', 'Cow'] },
  harad: { houses: ['HaradBuildingFarm', 'HaradBuildingArmyK'], goods: ['Urn01', 'Urn02', 'OrcMeatRack01', 'GenericTorch2', 'FireCampfire', 'CartPiece'], animals: ['GoatMale', 'Boar'] },
  rhun: { houses: ['Easterling_House_01', 'Easterling_House_02'], goods: ['Easterling_Rack1', 'Easterling_Rack2', 'Barrel02', 'CartWreck', 'Bones04'], animals: ['Boar', 'HorseGrazing1'] },
  dwarven: { houses: ['DwarvenBuilding01P', 'DwarvenBuilding02P', 'DwarvenBuilding03P'], goods: ['Barrel02', 'IthilienSupplies01', 'IthilienSupplies05', 'Bench02'], animals: ['GoatMale'] },
} as const satisfies Record<string, FarmKit>;

const CAMP_GOODS = ['OrcMeatRack01', 'OrcMeatRack02', 'Cauldron', 'BrokenFurniture', 'PolesSkull01', 'PolesSkull02', 'PolesSkull03', 'Skeleton', 'GenericTorch2', 'WeaponRack01', 'WeaponRack03', 'WeaponRack04', 'WeaponRack05', 'DeathCage'] as const;

export const CAMP_KITS = {
  orc: { tents: ['OrcTent', 'OrcTentB', 'Tent01'], stakes: ['BarricadeSharp', 'BarricadeSharp', 'SpikePatch01', 'SpikeBarricade'], fires: ['FireCampfireNight'], goods: CAMP_GOODS },
  goblin: { tents: ['GoblinTent2', 'GoblinTent3', 'GoblinTent4', 'OrcTentB'], stakes: ['BarricadeSharp', 'BarricadeSharp', 'PolesSkull03'], fires: ['FireCampfireNight'], goods: CAMP_GOODS },
  refugee: { tents: ['RohanRefugeeCampA', 'RohanRefugeeCampB', 'RohanRefugeeCampC', 'RohanTent01'], stakes: [], fires: ['FireCampfireNight'], goods: ['LogBlock01', 'LogBlock02', 'PMClotheLine01', 'Cart01', 'IthilienSupplies04', 'Haystack', 'Stool03'] },
} as const satisfies Record<string, CampKit>;

export const BONES: readonly string[] = number('Bones', [1, 2, 3, 4, 5, 6, 7]);

export const BATTLE_REMAINS = {
  dead: ['DeadOrcA', 'DeadOrcB', 'DeadOrcC', 'DeadOrcD', 'DeadOrcE', 'DeadOrcF'],
  barricades: ['Barricade02d', 'Barricade03d', 'BrokenDoor'],
  arms: ['WeaponRack01', 'WeaponRack03', 'WeaponRack05'],
} as const;

export const FISHING_KIT = {
  rowboats: ['Celduin_Boat01', 'Celduin_Boat02'],
  sailboats: ['Celduin_Boat03', 'Celduin_Boat04'],
  nets: ['Celduin_FishNet01', 'Celduin_FishNet02', 'Celduin_FishNet03'],
  traps: ['Celduin_LobTrap01', 'Celduin_LobTrap02', 'Celduin_LobTrap03'],
  goods: ['Celduin_Rope01', 'Celduin_Rope02', 'RopeCoil', 'Celduin_Barrel01', 'Celduin_Barrel02', 'Barrel02'],
} as const;

export const LUMBER_KIT = {
  piles: ['TimberPile01', 'TimberPile02', 'TimberPile03'],
  stumps: ['PTStump01', 'PTStump02', 'PTStump03'],
  logs: ['TreeLog', 'PTrunk_M', 'PTrunk_L'],
  snowyLogs: ['TreeSnowyDeadLog01'],
  tools: ['Beams', 'WoodBeams02', 'LogBlock01', 'LogBlock02', 'Cart01'],
} as const;

export const UNFISHED_BIOMES: ReadonlySet<string> = new Set(['mordor', 'wasteland', 'deadMarshes', 'fangorn', 'mirkwood', 'lorien', 'angmar', 'forochel', 'alpine', 'snow', 'mistyMountains']);

export const UNFELLED_BIOMES: ReadonlySet<string> = new Set(['mordor', 'wasteland', 'deadMarshes', 'fangorn', 'mirkwood', 'lorien']);

export const WANDER_POINT = 'AnimalWanderPoint';

export const GARRISON_TOWER = 'RuinedTower';
export const SNOWY_GARRISON_TOWER = 'RuinedTowerSnow';

const herd = (size: readonly [number, number], ...templates: string[]): HerdKit => ({ templates, size });
const DEER = herd([2, 4], 'DeerFemale', 'DeerFemale', 'DeerMale');
const ELK = herd([2, 3], 'ElkFemale', 'ElkMale');
const RABBITS = herd([2, 5], 'Rabbit');
const BOARS = herd([1, 3], 'Boar');
const RACCOONS = herd([1, 3], 'Raccoon');
const GOATS = herd([3, 5], 'GoatMale', 'GoatFemale');
const HORSES = herd([2, 4], 'HorseGrazing1', 'HorseGrazing2', 'HorseGrazing3', 'HorseGrazing4');
const WOLVES = herd([2, 3], 'Wolf');
const BEAR = herd([1, 1], 'Bear');
const EGRETS = herd([2, 3], 'Egret', 'EgretB');
const CROWS = herd([2, 5], 'Crow');
const DOVES = herd([4, 7], 'Dove_white_in_game', 'Dove_white_in_game', 'Dove_Perched');

export interface BiomeScenes {
  ruins: readonly (keyof typeof RUIN_KITS)[];
  farms: readonly (keyof typeof FARM_KITS)[];
  camps: readonly (keyof typeof CAMP_KITS)[];
  herds: readonly HerdKit[];
}

const BIOME_SCENES: Readonly<Record<string, BiomeScenes>> = {
  temperate: { ruins: ['gondor', 'ithilien', 'amonHen', 'weathertop'], farms: ['gondor', 'rohan'], camps: ['orc', 'refugee'], herds: [RABBITS, DEER, BOARS, RACCOONS] },
  woodland: { ruins: ['ithilien', 'gondor', 'amonHen'], farms: ['gondor'], camps: ['orc'], herds: [DEER, RABBITS, RACCOONS, BEAR] },
  dry: { ruins: ['gondor', 'weathertop', 'amonHen'], farms: ['harad'], camps: ['orc'], herds: [BOARS, GOATS, RABBITS, HORSES] },
  alpine: { ruins: ['dwarven', 'gondorSnow', 'elvenSnow'], farms: ['dwarven'], camps: ['goblin'], herds: [WOLVES, GOATS, ELK] },
  snow: { ruins: ['dwarven', 'gondorSnow', 'elvenSnow'], farms: ['dwarven'], camps: ['goblin'], herds: [WOLVES, GOATS, ELK] },
  wasteland: { ruins: ['gondor', 'morgul'], farms: [], camps: ['orc'], herds: [CROWS] },
  rohan: { ruins: ['rohan', 'gondor'], farms: ['rohan'], camps: ['refugee', 'orc'], herds: [HORSES, GOATS, RABBITS, BOARS] },
  ithilien: { ruins: ['ithilien', 'ithilien', 'gondor', 'amonHen'], farms: ['gondor'], camps: ['orc'], herds: [DEER, RABBITS, EGRETS] },
  mordor: { ruins: ['morgul'], farms: [], camps: ['orc'], herds: [CROWS] },
  lorien: { ruins: ['amonHen', 'ithilien'], farms: [], camps: [], herds: [DEER, RABBITS] },
  fangorn: { ruins: ['amonHen'], farms: [], camps: ['orc'], herds: [DEER, BEAR, RACCOONS] },
  mirkwood: { ruins: ['amonHen', 'ithilien'], farms: [], camps: ['orc'], herds: [WOLVES, RACCOONS, DEER] },
  shire: { ruins: ['amonHen'], farms: ['shire'], camps: [], herds: [RABBITS, herd([2, 4], 'Sheep'), herd([1, 3], 'Cow'), RACCOONS] },
  mistyMountains: { ruins: ['dwarven', 'gondorSnow', 'elvenSnow'], farms: [], camps: ['goblin'], herds: [WOLVES, GOATS, ELK, BEAR] },
  rhun: { ruins: ['weathertop', 'gondor'], farms: ['rhun'], camps: ['orc'], herds: [BOARS, HORSES] },
  harad: { ruins: ['weathertop', 'gondor'], farms: ['harad'], camps: ['orc'], herds: [BOARS, GOATS, CROWS] },
  deadMarshes: { ruins: ['gondor'], farms: [], camps: ['orc'], herds: [EGRETS, CROWS, RACCOONS] },
  angmar: { ruins: ['gondorSnow', 'elvenSnow', 'dwarven'], farms: [], camps: ['goblin'], herds: [WOLVES, ELK] },
  dale: { ruins: ['gondor', 'weathertop'], farms: ['dale'], camps: ['refugee'], herds: [RABBITS, DEER, herd([1, 3], 'Cow')] },
  dunland: { ruins: ['amonHen', 'weathertop'], farms: ['dunland'], camps: ['orc'], herds: [GOATS, BOARS, WOLVES] },
  forochel: { ruins: ['elvenSnow', 'dwarven', 'gondorSnow'], farms: ['dwarven'], camps: ['goblin'], herds: [WOLVES, ELK] },
  belfalas: { ruins: ['harlindon', 'ithilien', 'gondor'], farms: ['gondor'], camps: ['refugee'], herds: [EGRETS, RABBITS, DOVES] },
};

export const getBiomeScenes = (id: string): BiomeScenes => BIOME_SCENES[id] ?? BIOME_SCENES.temperate;

export const SCENE_TEMPLATES: readonly string[] = [
  ...new Set([
    ...Object.values(RUIN_KITS).flatMap((kit) => [...kit.walls.map(({ template }) => template), ...kit.columns, ...kit.blocks, ...kit.rubble, ...kit.buildings, ...kit.statues]),
    ...Object.values(FARM_KITS).flatMap((kit) => [...kit.houses, ...kit.goods, ...kit.animals]),
    SHIRE_FIELD.fence,
    ...SHIRE_FIELD.stacks,
    ...SHIRE_FIELD.crops.flatMap(({ plants }) => plants),
    ...Object.values(CAMP_KITS).flatMap((kit) => [...kit.tents, ...kit.stakes, ...kit.fires, ...kit.goods]),
    ...Object.values(BIOME_SCENES).flatMap((scenes) => scenes.herds.flatMap(({ templates }) => templates)),
    ...BONES,
    ...Object.values(BATTLE_REMAINS).flat(),
    ...Object.values(FISHING_KIT).flat(),
    ...Object.values(LUMBER_KIT).flat(),
    ...STANDING_STONES,
    ...STANDING_ROCKS,
    TOMBS.tomb,
    TOMBS.headstone,
    ...TOMBS.posts,
    WANDER_POINT,
    LEANING_TREE.template,
    GARRISON_TOWER,
    SNOWY_GARRISON_TOWER,
  ]),
];
