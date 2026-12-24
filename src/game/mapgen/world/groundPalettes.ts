export interface GroundPalette {
  grass: readonly string[];
  meadow: readonly string[];
  dirt: readonly string[];
  path: readonly string[];
  floor: readonly string[];
  rock: readonly string[];
  cliff: readonly string[];
}

const LOTHLORIEN: GroundPalette = {
  grass: ['LothlorienGrass17', 'LothlorienGrass21', 'LothlorienGrass16'],
  meadow: ['GrassRivendell01'],
  dirt: ['DirtRivendell03'],
  path: ['DirtRivendell03'],
  floor: ['LothlorienDirt08'],
  rock: ['RockMirkWood01'],
  cliff: ['CliffShire03', 'CliffShire02'],
};

const CARADHRAS: GroundPalette = {
  grass: ['SnowCaradhras06', 'SnowCaradhras13', 'SnowCaradhras21', 'SnowCaradhras04'],
  meadow: ['SnowCaradhras20'],
  dirt: ['SnowCaradhras04'],
  path: ['DirtSnowType1'],
  floor: ['DirtSnowType1'],
  rock: ['RockCaradhras05', 'RockCaradhras04'],
  cliff: ['CliffCaradhras02', 'CliffCaradhras02a', 'CliffCaradhras01'],
};

const MORDOR: GroundPalette = {
  grass: ['DirtMordor01', 'DirtMordor04', 'DirtMordor03'],
  meadow: ['MorDirt07'],
  dirt: ['DirtMordor11', 'MorDirt07'],
  path: ['DirtMordor11', 'MorDirt07'],
  floor: ['DirtMordor17'],
  rock: ['RockMordor01', 'RockMordor03'],
  cliff: ['CliffMordor03', 'CliffMordor03a', 'CliffMordor05a'],
};

export const GROUND_PALETTES: Readonly<Record<string, GroundPalette>> = {
  temperate: {
    grass: ['GrassMediumType46', 'GrassMediumType47', 'GrassMediumType10c', 'GrassMediumType44b', 'GrassHarlindon01'],
    meadow: ['GrassMediumType44b', 'GrassHarlindon01'],
    dirt: ['MorDirt04', 'DirtShire12', 'DirtEttenmoors01'],
    path: ['MorDirt04', 'MorDirt05', 'DirtShire12'],
    floor: ['MorDirt05', 'GrassAnfalas06'],
    rock: ['RockIsengard05', 'RockIsengard10'],
    cliff: ['CliffRohan03', 'CliffRohan04', 'CliffDunharrow03'],
  },
  woodland: { ...LOTHLORIEN, grass: ['LothlorienGrass17', 'GrassMediumType46', 'LothlorienGrass21'], cliff: ['CliffShire02', 'CliffShire03', 'CliffMirkWood01'] },
  dry: {
    grass: ['GrassErebor08', 'GrassForlindon02', 'GrassErebor03'],
    meadow: ['GrassForlindon02'],
    dirt: ['DirtShire12', 'DirtRhun01'],
    path: ['DirtShire12'],
    floor: ['GrassErebor06'],
    rock: ['RockRohan08', 'RockArnor02'],
    cliff: ['CliffRhun01', 'CliffRhun02', 'CliffAnfalas01'],
  },
  alpine: {
    grass: ['GrassAnfalas06', 'GrassAnfalas04'],
    meadow: ['GrassAnfalas05'],
    dirt: ['DirtEttenmoors01', 'DirtDeadMarshes05'],
    path: ['DirtEttenmoors01'],
    floor: ['DirtEttenmoors03'],
    rock: ['RockEmynMuil02'],
    cliff: ['CliffEmynMuil01', 'CliffEmynMuil02', 'CliffDunharrow03'],
  },
  wasteland: MORDOR,
  snow: CARADHRAS,
  rohan: {
    grass: ['GrassRohan12', 'GrassRohan23', 'GrassRohan24'],
    meadow: ['GrassRohan24'],
    dirt: ['GrassRohan04', 'MorDirt04'],
    path: ['MorDirt04', 'DirtShire12'],
    floor: ['MorDirt05'],
    rock: ['RockRohan14', 'RockRohan13'],
    cliff: ['CliffRohan02', 'CliffRohan07', 'CliffRohan03'],
  },
  ithilien: {
    grass: ['GrassMediumType44b', 'GrassMediumType40', 'PelanorGrass07'],
    meadow: ['GrassMediumType47'],
    dirt: ['IthilienDirt12', 'PelanorGrass06'],
    path: ['IthilienDirt12'],
    floor: ['MorDirt05'],
    rock: ['RockIthilien01'],
    cliff: ['CliffMediumType9', 'CliffMediumType16b'],
  },
  mordor: MORDOR,
  lorien: LOTHLORIEN,
  fangorn: {
    grass: ['GrassMediumType46', 'FangornDirt13b', 'FangornDirt13ab'],
    meadow: ['GrassMediumType47'],
    dirt: ['DirtRivendell03'],
    path: ['DirtRivendell03', 'DirtRivendell04'],
    floor: ['FangornDirt13a', 'FangornDirt09a'],
    rock: ['RockMirkWood01'],
    cliff: ['CliffFangorn01', 'CliffFangorn03'],
  },
  mirkwood: {
    grass: ['GrassMirkWood01', 'GrassMirkWood04', 'GrassMirkWood02'],
    meadow: ['GrassMirkWood02'],
    dirt: ['DirtMirkWood07', 'DirtMirkWood04'],
    path: ['DirtRivendell04'],
    floor: ['DirtMirkWood03'],
    rock: ['RockMirkWood01', 'RockMirkWood02'],
    cliff: ['CliffMirkWood01', 'CliffMirkWood02'],
  },
  shire: {
    grass: ['GrassShire01', 'GrassShire02', 'GrassShire10'],
    meadow: ['GrassShire08'],
    dirt: ['GrassShire04', 'DirtShire12'],
    path: ['DirtShire12', 'DirtShire04'],
    floor: ['GrassShire14'],
    rock: ['RockIsengard06'],
    cliff: ['CliffShire02', 'CliffShire01', 'CliffShire04'],
  },
  mistyMountains: CARADHRAS,
  rhun: {
    grass: ['GrassRhun02', 'GrassRhun01', 'PelanorGrass07'],
    meadow: ['GrassRohan04'],
    dirt: ['DirtRhun01', 'DirtRohan07'],
    path: ['DirtRhun01'],
    floor: ['GrassRohan04'],
    rock: ['RockRohan08'],
    cliff: ['CliffRhun01', 'CliffRhun02', 'CliffRhun04'],
  },
  harad: {
    grass: ['DirtRhun02', 'RohanDirt01', 'RohanDirt02'],
    meadow: ['LotRSandType02'],
    dirt: ['DirtRhun07', 'DirtRhun05'],
    path: ['RohanDirt03'],
    floor: ['DirtRhun05a'],
    rock: ['LotRDesertCliffType04'],
    cliff: ['LotRDesertCliffType02', 'LotRDesertCliffType03'],
  },
  deadMarshes: {
    grass: ['DirtDeadMarshes09', 'DirtDeadMarshes10', 'DirtDeadMarshes05'],
    meadow: ['GrassDeadMarshes01'],
    dirt: ['DirtDeadMarshes04', 'MorDirt05'],
    path: ['DirtDeadMarshes08'],
    floor: ['DirtDeadMarshes03'],
    rock: ['RockEmynMuil02'],
    cliff: ['CliffEmynMuil02', 'CliffEmynMuil01'],
  },
  angmar: {
    ...CARADHRAS,
    grass: ['SnowCaradhras06', 'SnowEttenmoors01', 'SnowCaradhras04'],
    meadow: ['SnowCaradhras21'],
    rock: ['RockCaradhras02'],
    cliff: ['CliffEttenmoors01', 'CliffEmynMuil02'],
  },
  dale: {
    grass: ['GrassErebor08', 'GrassIronHills06', 'GrassErebor06'],
    meadow: ['GrassIronHills02'],
    dirt: ['DirtShire12', 'MorDirt04'],
    path: ['MorDirt04', 'DirtShire12'],
    floor: ['GrassIronHills02'],
    rock: ['RockErebor01', 'RockEmynMuil02'],
    cliff: ['CliffIronHills08', 'CliffIronHills06', 'CliffErebor01'],
  },
  dunland: {
    grass: ['GrassIsengard06', 'GrassIsengard07', 'GrassIsengard02'],
    meadow: ['GrassIsengard06'],
    dirt: ['GrassBrownLands07', 'IthilienDirt12'],
    path: ['IthilienDirt12'],
    floor: ['GrassIsengard04'],
    rock: ['RockIsengard05'],
    cliff: ['CliffLargeType4', 'CliffLargeType2'],
  },
  forochel: {
    ...CARADHRAS,
    grass: ['SnowCaradhras06', 'SnowCaradhras04', 'SnowCaradhras05'],
    meadow: ['SnowCaradhras02'],
    path: ['SnowCaradhras13', 'SnowCaradhras16'],
    cliff: ['CliffCaradhras10', 'CliffCaradhras03'],
  },
  belfalas: {
    grass: ['GrassMediumType46', 'GrassMediumType47', 'GrassRohan12', 'GrassMediumType44b'],
    meadow: ['GrassMediumType44b'],
    dirt: ['MorDirt04', 'DirtShire12'],
    path: ['MorDirt04', 'DirtShire12'],
    floor: ['MorDirt05'],
    rock: ['RockRohan07', 'RockRohan08'],
    cliff: ['CliffAnfalas01', 'CliffRhun01', 'CliffRhun02'],
  },
};
