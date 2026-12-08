import { DEFAULT_BORDER } from '../../formats/map/mapBuilder';
import { MAX_MAP_CELLS } from '../../formats/map/mapCheck';
import type { StartLayout, SymmetryMode } from './generatorSettings';
import { createRandom } from './noise';
import { type Archetype, type ArchetypeId, type ChokeWidth, type CrossingKind, type MountainLevel, type RimStyle } from './archetypes/archetypeTypes';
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
    },
  };
};

export const resolveSettings = (settings: GenerationSettings): ResolvedSettings => {
  const archetype = getArchetype(settings.archetype);
  const random = createRandom(getStageSeed(settings.seed, 'options'), 0x0b7);
  const draws = Array.from({ length: 10 }, () => random.next());
  const pick = <T>(choice: OptionChoice<T> | undefined, auto: T, options: readonly T[], draw: number): T =>
    choice?.mode === 'set' ? choice.value : choice?.mode === 'random' ? options[Math.min(options.length - 1, Math.floor(draw * options.length))] : auto;
  const { layers, routes } = archetype;
  const layerCounts = Array.from({ length: layers.count[1] - layers.count[0] + 1 }, (_, at) => layers.count[0] + at);
  const entranceCounts = Array.from({ length: routes.entrances[1] - routes.entrances[0] + 1 }, (_, at) => routes.entrances[0] + at);
  const players = Math.min(MAX_PLAYERS, Math.max(0, settings.players | 0));
  const symmetry =
    settings.symmetry ?? (players === 0 ? 'none' : players > 2 && archetype.symmetries.includes('rotational') ? 'rotational' : archetype.symmetries[0]);
  const layout = settings.layout ?? (symmetry === 'rotational' && archetype.layouts.includes('ring') ? 'ring' : archetype.layouts[0]);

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
    layerStep: pick(settings.options.layerStep, layers.steps[Math.floor(draws[1] * layers.steps.length)], layers.steps, draws[1]),
    bases: pick(settings.options.bases, layers.baseSpan > 0 && draws[2] < layers.baseSpan ? 'span' : 'same', ['same', 'span', 'rows'] as const, draws[2]),
    entrances: pick(settings.options.entrances, routes.defaultEntrances, entranceCounts, draws[3]),
    chokes: pick(settings.options.chokes, routes.chokes, ['narrow', 'normal', 'open'] as const, draws[4]),
    rims: pick(settings.options.rims, 'mixed', Object.keys(RIM_PREFERENCES) as RimPreference[], draws[5]),
    mountains: pick(settings.options.mountains, archetype.mountains, ['low', 'medium', 'high'] as const, draws[6]),
    trails: pick(settings.options.trails, draws[7] < archetype.trails, [false, true], draws[7]),
    crossings: pick(settings.options.crossings, archetype.water.crossings, [1, 2, 3, 4], draws[8]),
    crossingKind: pick(settings.options.crossingKind, archetype.water.crossingKind, ['fords', 'mixed', 'bridges'] as const, draws[9]),
  };
};
