import { queryTextures, type Catalogue } from '../catalogue/buildCatalogue';
import type { TextureEntry, TextureSituation, TextureType } from '../catalogue/catalogueModel';
import { getShippedCatalogue } from '../catalogue/shippedCatalogue';
import { BIOME_IDS, findBiomeProfile, type GroundPart } from '../biomes/biomeProfiles';

export type { GroundPart };

export interface GroundSet {
  id: string;
  grass: readonly (readonly [string, number])[];
  meadow: readonly string[];
  floor: readonly string[];
  dirt: readonly string[];
  path: readonly string[];
  stone: readonly string[];
  ford: readonly string[];
  shore: readonly string[];
  bed: readonly string[];
  rock: readonly string[];
  cliff: readonly string[];
  snow: readonly string[];
}

const LISTED_PARTS = ['meadow', 'floor', 'dirt', 'path', 'stone', 'ford', 'shore', 'bed', 'rock', 'cliff', 'snow'] as const;

export const GROUND_SET_IDS: readonly string[] = BIOME_IDS;

const BASE_TYPES: Readonly<Record<string, readonly TextureType[]>> = {
  woodland: ['grass', 'forestFloor'],
  snow: ['snow'],
  wasteland: ['ash', 'dirt'],
};

const SUITED = 0.5;

const MAX_GRASS = 8;

const getTheme = (family: string): string => family.replace(/^(grass|dirt|rock|rocks|cliff|stone|snow|sand|mud)/i, '').replace(/(grass|dirt|rock|cliff|stone)$/i, '').toLowerCase();

const pick = (
  catalogue: Catalogue,
  biome: string,
  types: readonly TextureType[],
  count: number,
  options: { theme?: string; situation?: TextureSituation; exclude?: ReadonlySet<string> } = {},
): TextureEntry[] => {
  const found = queryTextures(catalogue, { types, biome, situation: options.situation }).filter(
    (entry) => !options.exclude?.has(entry.name.toLowerCase()) && ((entry.biomes as Record<string, number>)[biome] ?? 0) >= SUITED,
  );
  const themed = options.theme ? found.filter((entry) => getTheme(entry.family) === options.theme) : [];
  const picked = [...new Map([...themed, ...found].map((entry) => [entry.name.toLowerCase(), entry])).values()].slice(0, count);
  const borrowed = picked.length < count ? (TEXTURE_FALLBACKS[biome] ?? []).flatMap((next) => pick(catalogue, next, types, count, { ...options, theme: undefined })) : [];

  return [...new Map([...picked, ...borrowed].map((entry) => [entry.name.toLowerCase(), entry])).values()].slice(0, count);
};

const TEXTURE_FALLBACKS: Readonly<Record<string, readonly string[]>> = { alpine: ['temperate'], woodland: ['temperate'] };

export const getCatalogueGroundSet = (catalogue: Catalogue, biome: string): GroundSet => {
  const baseTypes = BASE_TYPES[biome] ?? ['grass'];
  const base = queryTextures(catalogue, { types: baseTypes, biome }).filter((entry) => (entry.biomes as Record<string, number>)[biome] >= 0.5);
  const families = new Map<string, TextureEntry[]>();

  for (const entry of base) {
    families.set(entry.family, [...(families.get(entry.family) ?? []), entry]);
  }
  const score = (entries: TextureEntry[]) =>
    entries.reduce((sum, entry) => sum + entry.weight * ((entry.biomes as Record<string, number>)[biome] ?? 0), 0) * Math.min(1, entries.length / 4);
  const [family, runnerUp = []] = [...families.values()].sort((a, b) => score(b) - score(a));
  const kin = family ? queryTextures(catalogue, { types: baseTypes }).filter((entry) => entry.family === family[0].family && !family.includes(entry)) : [];
  const grassEntries = [...(family ?? base), ...kin, ...runnerUp].slice(0, MAX_GRASS);
  const theme = family ? getTheme(family[0].family) : undefined;
  const best = Math.max(...grassEntries.map((entry) => entry.weight), 1e-6);
  const grass = grassEntries.map((entry): [string, number] => [entry.name, Number(Math.max(0.8, Math.sqrt(entry.weight / best) * 4).toFixed(2))]);
  const used = new Set(grassEntries.map((entry) => entry.name.toLowerCase()));
  const names = (entries: TextureEntry[]) => entries.map((entry) => entry.name);
  const dirt = pick(catalogue, biome, biome === 'wasteland' ? ['rock', 'dirt', 'ash'] : ['dirt'], 4, { theme, exclude: used });
  const trodden = pick(catalogue, biome, ['path', 'dirt'], 2, { theme, situation: 'atBase', exclude: used });
  const floor = pick(catalogue, biome, ['forestFloor'], 2, { theme, situation: 'underForest', exclude: used });

  return {
    id: biome,
    grass,
    meadow: names(pick(catalogue, biome, [...baseTypes, 'meadow'], 5, { exclude: new Set([...used, ...queryTextures(catalogue, { biome }).filter((entry) => entry.family === family?.[0].family).map((entry) => entry.name.toLowerCase())]) })),
    floor: names(floor.length ? floor : dirt.slice(0, 1)),
    dirt: names(dirt),
    path: names(trodden.length ? trodden : pick(catalogue, biome, ['path', 'dirt'], 2, { theme, exclude: used })),
    stone: names(pick(catalogue, biome, ['paved'], 1, { theme })),
    ford: names(pick(catalogue, biome, ['ford', 'riverbed'], 1)),
    shore: names(pick(catalogue, biome, ['sand', 'mud', 'dirt'], 2, { situation: 'nearWater', exclude: used })),
    bed: names(pick(catalogue, biome, ['riverbed'], 2)),
    rock: names(pick(catalogue, biome, ['rock'], 2, { theme })),
    cliff: names(pick(catalogue, biome, ['cliff'], 5, { theme })),
    snow: biome === 'alpine' ? names(pick(catalogue, 'snow', ['snow'], 5)) : [],
  };
};

const PART_TYPES: Readonly<Record<GroundPart, readonly TextureType[]>> = {
  grass: ['grass', 'meadow'],
  meadow: ['grass', 'meadow'],
  floor: ['forestFloor', 'dirt', 'grass'],
  dirt: ['dirt', 'mud', 'sand', 'ash'],
  path: ['path', 'dirt'],
  stone: ['paved'],
  ford: ['ford', 'riverbed'],
  shore: ['sand', 'mud', 'dirt'],
  bed: ['riverbed'],
  rock: ['rock'],
  cliff: ['cliff'],
  snow: ['snow'],
};

const PART_COUNTS: Readonly<Record<(typeof LISTED_PARTS)[number], number>> = { meadow: 5, floor: 2, dirt: 4, path: 2, stone: 1, ford: 1, shore: 2, bed: 2, rock: 2, cliff: 5, snow: 5 };

export const getBiomeGroundSet = (catalogue: Catalogue, id: string): GroundSet => {
  const profile = findBiomeProfile(id);
  const base = getCatalogueGroundSet(catalogue, profile?.base ?? id);

  if (!profile) {
    return base;
  }
  const family = (part: GroundPart): TextureEntry[] => {
    const pattern = profile.ground[part];

    return pattern ? queryTextures(catalogue, { types: profile.groundTypes?.[part] ?? PART_TYPES[part] }).filter((entry) => pattern.test(entry.name)) : [];
  };
  const grassEntries = family('grass').slice(0, MAX_GRASS);
  const best = Math.max(...grassEntries.map((entry) => entry.weight), 1e-6);
  const grass = grassEntries.length
    ? grassEntries.map((entry): [string, number] => [entry.name, Number(Math.max(0.8, Math.sqrt(entry.weight / best) * 4).toFixed(2))])
    : base.grass;
  const grassNames = new Set(grass.map(([name]) => name.toLowerCase()));
  const parts = Object.fromEntries(
    LISTED_PARTS.map((part) => {
      const names = family(part)
        .map((entry) => entry.name)
        .filter((name) => part === 'snow' || !grassNames.has(name.toLowerCase()))
        .slice(0, PART_COUNTS[part]);

      return [part, names.length ? names : base[part]];
    }),
  ) as unknown as Pick<GroundSet, (typeof LISTED_PARTS)[number]>;

  return { ...parts, id, grass };
};

export const resolveGroundSets = (ids: readonly string[], hasType: (name: string) => boolean = () => true, catalogue: Catalogue = getShippedCatalogue()): GroundSet[] => {
  const known = ids.filter((id) => GROUND_SET_IDS.includes(id));
  const chosen = (known.length ? known : [GROUND_SET_IDS[0]]).map((id) => getBiomeGroundSet(catalogue, id));

  return chosen.map((set) => {
    const grass = set.grass.filter(([name]) => hasType(name));
    const fallback = grass[0]?.[0] ?? set.grass[0]?.[0] ?? set.dirt[0] ?? 'DefaultTerrain';
    const parts = Object.fromEntries(
      LISTED_PARTS.map((part) => {
        const held = set[part].filter(hasType);

        return [part, held.length || part === 'snow' ? held : [fallback]];
      }),
    ) as unknown as Pick<GroundSet, (typeof LISTED_PARTS)[number]>;

    return { ...set, ...parts, grass: grass.length ? grass : [[fallback, 1]] };
  });
};

export const listGroundSetTypes = (set: GroundSet): string[] => [...new Set([...set.grass.map(([name]) => name), ...LISTED_PARTS.flatMap((part) => set[part])])];
