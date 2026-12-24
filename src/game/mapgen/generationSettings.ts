import type { SketchGrid } from './sketch/sketchRaster';
import { DEFAULT_BORDER } from '../../formats/map/mapBuilder';
import { MAX_MAP_CELLS } from '../../formats/map/mapCheck';
import type { StartLayout, SymmetryMode } from './generatorSettings';
import { createRandom } from './noise';
import { type Archetype, type ArchetypeId, type ChokeWidth, type CoastKind, type CrossingKind, type MountainLevel, type RimStyle, type LakeForm, type RiverForm, type RiverKind, type SeaKind, type WaterChances } from './archetypes/archetypeTypes';
import { ARCHETYPE_IDS, getArchetype } from './archetypes/listArchetypes';
import { getStageSeed } from './plan/stageSeeds';

export type OptionChoice<T> = { mode: 'auto' } | { mode: 'set'; value: T } | { mode: 'random' };

export type BasePlacement = 'same' | 'span' | 'rows';

export type RimPreference = 'mixed' | 'cliffs' | 'steepBanks' | 'slopeBands' | 'stepped';

export interface GenerationOptions {
  layers?: OptionChoice<number>;
  layerStep?: OptionChoice<number>;
  bases?: OptionChoice<BasePlacement>;
  entrances?: OptionChoice<number>;
  chokes?: OptionChoice<ChokeWidth>;
  rims?: OptionChoice<RimPreference>;
  mountains?: OptionChoice<MountainLevel>;
  trails?: OptionChoice<boolean>;
  crossings?: OptionChoice<number>;
  crossingKind?: OptionChoice<CrossingKind>;
  sea?: OptionChoice<SeaKind>;
  coast?: OptionChoice<CoastKind>;
  river?: OptionChoice<RiverKind>;
  lake?: OptionChoice<boolean>;
}

export interface GenerationSettings {
  width: number;
  height: number;
  border: number;
  players: number;
  layout?: StartLayout;
  symmetry?: SymmetryMode;
  archetype: ArchetypeId;
  seed: number;
  options: GenerationOptions;
  moisture?: number;
}

export interface ResolvedSettings {
  width: number;
  height: number;
  border: number;
  players: number;
  layout: StartLayout;
  symmetry: SymmetryMode;
  archetype: Archetype;
  seed: number;
  layers: number;
  layerStep: number;
  bases: BasePlacement;
  entrances: number;
  chokes: ChokeWidth;
  rims: RimPreference;
  mountains: MountainLevel;
  trails: boolean;
  crossings: number;
  crossingKind: CrossingKind;
  sea: SeaKind;
  coast: CoastKind;
  river: RiverKind;
  riverForm: RiverForm;
  hasConfluence: boolean;
  lake: boolean;
  lakeForm: LakeForm;
  secondLakeForm?: LakeForm;
  hasChanceWater: boolean;
  seaDrop: number;
  sketch?: SketchGrid;
}

export const RIM_PREFERENCES: Record<RimPreference, RimStyle | undefined> = {
  mixed: undefined,
  cliffs: 'cliff',
  steepBanks: 'steepBank',
  slopeBands: 'slopeBand',
  stepped: 'steppedTerraces',
};

export const DEFAULT_GENERATION_SETTINGS: GenerationSettings = {
  width: 300,
  height: 300,
  border: DEFAULT_BORDER,
  players: 2,
  archetype: 'riverValley',
  seed: 1,
  options: {},
};

const MAX_CROSSINGS = 4;

export const SEA_KINDS: readonly SeaKind[] = ['narrow', 'wide'];
export const COAST_KINDS: readonly CoastKind[] = ['beaches', 'cliffs'];
export const RIVER_KINDS: readonly RiverKind[] = ['none', 'narrow', 'wide', 'delta'];

const CLIFF_DROP: [number, number] = [80, 150];
const VALLEY_DROP: [number, number] = [55, 70];

const WIDE_SEA_CELLS = 28_000;
const LAND_PER_PLAYER = 14_000;

const getWideSeaChance = (playable: number, players: number): number => {
  if (playable - WIDE_SEA_CELLS < Math.max(1, players) * LAND_PER_PLAYER) {
    return 0;
  }
  return playable < 80_000 ? 0.12 : playable < 110_000 ? 0.25 : 0.38;
};

const pickWeighted = <T extends string>(weights: Partial<Record<T, number>>, draw: number): T => {
  const entries = Object.entries(weights) as [T, number][];
  let left = draw * entries.reduce((sum, [, weight]) => sum + weight, 0);

  return (entries.find(([, weight]) => (left -= weight) < 0) ?? entries[entries.length - 1])[0];
};

const RIVER_FORMS: Record<RiverKind, readonly RiverForm[]> = { none: ['winding'], narrow: ['brook', 'winding', 'gorge'], wide: ['winding', 'gorge', 'broad', 'braided'], delta: ['winding'] };

const TWO_LAKES_CELLS = 85_000;

const pickLakeForm = (chances: WaterChances | undefined, river: RiverKind, moisture = 0.5, draw: number, but?: LakeForm): LakeForm => {
  const hasRiver = river !== 'none' || (!!chances && !hasRiverChoice(chances));
  const weights = Object.fromEntries(
    Object.entries(chances?.lakeForms ?? {})
      .map(([form, weight]) => [form, form === but || (form === 'oxbow' && !hasRiver) ? 0 : form === 'marsh' ? weight * 2 * moisture ** 1.5 : weight] as const)
      .filter(([, weight]) => weight > 0),
  ) as Partial<Record<LakeForm, number>>;

  return Object.keys(weights).length ? pickWeighted<LakeForm>(weights, draw) : 'large';
};

export const hasRiverChoice = (chances: WaterChances | undefined): boolean => !!chances && Object.entries(chances.river).some(([kind, weight]) => kind !== 'none' && weight > 0);

const pickRiverForm = (river: RiverKind, chances: WaterChances | undefined, draw: number): RiverForm => {
  const weights = Object.fromEntries(RIVER_FORMS[river].map((form) => [form, chances?.forms[form] ?? 0]).filter(([, weight]) => weight)) as Partial<Record<RiverForm, number>>;

  return Object.keys(weights).length ? pickWeighted<RiverForm>(weights, draw) : 'winding';
};

const MAX_PLAYERS = 8;

const readChoice = <T>(value: unknown, isValue: (given: unknown) => given is T): OptionChoice<T> => {
  const given = (value && typeof value === 'object' ? value : {}) as { mode?: unknown; value?: unknown };

  if (given.mode === 'random') {
    return { mode: 'random' };
  }
  return given.mode === 'set' && isValue(given.value) ? { mode: 'set', value: given.value } : { mode: 'auto' };
};

const isOneOf =
  <T extends string>(options: readonly T[]) =>
  (given: unknown): given is T =>
    options.includes(given as T);

const isWhole =
  (low: number, high: number) =>
  (given: unknown): given is number =>
    typeof given === 'number' && Number.isInteger(given) && given >= low && given <= high;

export const readGenerationSettings = (value: unknown): GenerationSettings => {
  const given = (value && typeof value === 'object' ? value : {}) as Partial<Record<keyof GenerationSettings, unknown>>;
  const fallback = DEFAULT_GENERATION_SETTINGS;
  const whole = (field: unknown, low: number, high: number, otherwise: number) => (isWhole(low, high)(field) ? field : otherwise);
  const options = (given.options && typeof given.options === 'object' ? given.options : {}) as Partial<Record<keyof GenerationOptions, unknown>>;

  return {
    width: whole(given.width, 80, MAX_MAP_CELLS, fallback.width),
    height: whole(given.height, 80, MAX_MAP_CELLS, fallback.height),
    border: whole(given.border, 0, MAX_MAP_CELLS, fallback.border),
    players: whole(given.players, 0, MAX_PLAYERS, fallback.players),
    layout: isOneOf<StartLayout>(['corners', 'ring', 'lines', 'free'])(given.layout) ? given.layout : undefined,
    symmetry: isOneOf<SymmetryMode>(['none', 'rotational', 'mirror'])(given.symmetry) ? given.symmetry : undefined,
    archetype: isOneOf(ARCHETYPE_IDS)(given.archetype) ? given.archetype : fallback.archetype,
    seed: whole(given.seed, 0, 0xffffffff, fallback.seed),
    options: {
      layers: readChoice(options.layers, isWhole(1, 4)),
      layerStep: readChoice(options.layerStep, isWhole(20, 120)),
      bases: readChoice(options.bases, isOneOf<BasePlacement>(['same', 'span', 'rows'])),
      entrances: readChoice(options.entrances, isWhole(1, 6)),
      chokes: readChoice(options.chokes, isOneOf<ChokeWidth>(['narrow', 'normal', 'open'])),
      rims: readChoice(options.rims, isOneOf(Object.keys(RIM_PREFERENCES) as RimPreference[])),
      mountains: readChoice(options.mountains, isOneOf<MountainLevel>(['low', 'medium', 'high'])),
      trails: readChoice(options.trails, (field): field is boolean => typeof field === 'boolean'),
      crossings: readChoice(options.crossings, isWhole(1, MAX_CROSSINGS)),
      crossingKind: readChoice(options.crossingKind, isOneOf<CrossingKind>(['fords', 'mixed', 'bridges'])),
      sea: readChoice(options.sea, isOneOf(SEA_KINDS)),
      coast: readChoice(options.coast, isOneOf(COAST_KINDS)),
      river: readChoice(options.river, isOneOf(RIVER_KINDS)),
      lake: readChoice(options.lake, (field): field is boolean => typeof field === 'boolean'),
    },
  };
};

export const resolveSettings = (settings: GenerationSettings): ResolvedSettings => {
  const archetype = getArchetype(settings.archetype);
  const random = createRandom(getStageSeed(settings.seed, 'options'), 0x0b7);
  const draws = Array.from({ length: 22 }, () => random.next());
  const pick = <T>(choice: OptionChoice<T> | undefined, auto: T, options: readonly T[], draw: number): T =>
    choice?.mode === 'set' ? choice.value : choice?.mode === 'random' ? options[Math.min(options.length - 1, Math.floor(draw * options.length))] : auto;
  const { layers, routes } = archetype;
  const layerCounts = Array.from({ length: layers.count[1] - layers.count[0] + 1 }, (_, at) => layers.count[0] + at);
  const entranceCounts = Array.from({ length: routes.entrances[1] - routes.entrances[0] + 1 }, (_, at) => routes.entrances[0] + at);
  const players = Math.min(MAX_PLAYERS, Math.max(0, settings.players | 0));
  const symmetry =
    settings.symmetry ?? (players === 0 ? 'none' : players > 2 && archetype.symmetries.includes('rotational') ? 'rotational' : archetype.symmetries[0]);
  const layout = settings.layout ?? (symmetry === 'rotational' && archetype.layouts.includes('ring') ? 'ring' : archetype.layouts[0]);
  const { chances, sea: hasSea } = archetype.water;
  const playable = (settings.width - 2 * settings.border) * (settings.height - 2 * settings.border);
  const coast = hasSea ? pick(settings.options.coast, draws[12] < (chances?.cliffs ?? 0) ? 'cliffs' : 'beaches', COAST_KINDS, draws[12]) : 'beaches';
  const river = hasRiverChoice(chances) ? pick(settings.options.river, pickWeighted<RiverKind>((coast === 'cliffs' && chances?.cliffRiver) || chances!.river, draws[10]), RIVER_KINDS, draws[10]) : 'none';
  const layerStep = pick(settings.options.layerStep, layers.steps[Math.floor(draws[1] * layers.steps.length)], layers.steps, draws[1]);
  const hasLake = !!chances?.lakeForms && pick(settings.options.lake, draws[11] < chances.lake, [false, true], draws[11]);
  const lakeForm = pickLakeForm(chances, river, settings.moisture, draws[17]);
  const [least, most] = river === 'wide' || river === 'delta' ? VALLEY_DROP : CLIFF_DROP;

  return {
    width: settings.width,
    height: settings.height,
    border: settings.border,
    players,
    layout,
    symmetry,
    archetype,
    seed: settings.seed >>> 0,
    layers: pick(settings.options.layers, layers.defaultCount, layerCounts, draws[0]),
    layerStep,
    bases: pick(settings.options.bases, layers.baseSpan > 0 && draws[2] < layers.baseSpan ? 'span' : 'same', ['same', 'span', 'rows'] as const, draws[2]),
    entrances: pick(settings.options.entrances, routes.defaultEntrances, entranceCounts, draws[3]),
    chokes: pick(settings.options.chokes, routes.chokes, ['narrow', 'normal', 'open'] as const, draws[4]),
    rims: pick(settings.options.rims, 'mixed', Object.keys(RIM_PREFERENCES) as RimPreference[], draws[5]),
    mountains: pick(settings.options.mountains, archetype.mountains, ['low', 'medium', 'high'] as const, draws[6]),
    trails: pick(settings.options.trails, draws[7] < archetype.trails, [false, true], draws[7]),
    crossings: pick(settings.options.crossings, archetype.water.crossings, [1, 2, 3, 4], draws[8]),
    crossingKind: pick(settings.options.crossingKind, archetype.water.crossingKind, ['fords', 'mixed', 'bridges'] as const, draws[9]),
    sea: hasSea ? pick(settings.options.sea, draws[13] < getWideSeaChance(playable, players) ? 'wide' : 'narrow', SEA_KINDS, draws[13]) : 'narrow',
    coast,
    river: river === 'delta' && !hasSea ? 'wide' : river,
    hasChanceWater: (settings.options.river?.mode ?? 'auto') === 'auto' && (settings.options.lake?.mode ?? 'auto') === 'auto',
    riverForm: pickRiverForm(river, chances, draws[15]),
    hasConfluence: river !== 'none' && river !== 'delta' && draws[16] < (chances?.confluence ?? 0),
    lake: hasLake,
    lakeForm,
    secondLakeForm: hasLake && playable >= TWO_LAKES_CELLS && draws[19] < (chances?.secondLake ?? 0) ? pickLakeForm(chances, river, settings.moisture, draws[18], lakeForm) : undefined,
    seaDrop: coast === 'cliffs' ? Math.max(layerStep, Math.round(least + (most - least) * draws[14])) : layerStep,
  };
};
