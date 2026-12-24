import { queryTextures, type Catalogue } from '../catalogue/buildCatalogue';
import type { TextureEntry, TextureSituation, TextureType } from '../catalogue/catalogueModel';
import { getShippedCatalogue } from '../catalogue/shippedCatalogue';
import type { BedMaterial } from '../plan/riverNature';
import { GROUND_PALETTES, type GroundPalette } from './groundPalettes';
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
  seabed: readonly string[];
  beach: readonly string[];
  wetSand: readonly string[];
  drySand: readonly string[];
  grassySand: readonly string[];
  road: readonly string[];
  rock: readonly string[];
  cliff: readonly string[];
  snow: readonly string[];
  bridge: readonly string[];
  shelf: readonly string[];
  riverbeds?: Readonly<Partial<Record<BedMaterial, { bed: string; bank: string }>>>;
  colours?: ReadonlyMap<string, readonly [number, number, number]>;
}

export const MOST_CONTRAST = 42;

const MEADOW_REACH = 24;

export const measureContrast = (a: readonly [number, number, number], b: readonly [number, number, number]): number =>
  Math.sqrt(0.9 * (a[0] - b[0]) ** 2 + 1.6 * (a[1] - b[1]) ** 2 + 0.5 * (a[2] - b[2]) ** 2);

const measureTint = (a: readonly [number, number, number], b: readonly [number, number, number]): number => Math.hypot(a[0] - a[1] - b[0] + b[1], a[1] - a[2] - b[1] + b[2]);

export const measureMismatch = (a: readonly [number, number, number], b: readonly [number, number, number]): number => Math.hypot(measureContrast(a, b), measureTint(a, b));

const LISTED_PARTS = ['meadow', 'floor', 'dirt', 'path', 'stone', 'ford', 'shore', 'bed', 'rock', 'cliff', 'snow'] as const;

const RESOLVED_PARTS = ['dirt', 'path', 'stone', 'floor', 'shore', 'bed', 'ford', 'seabed', 'beach', 'wetSand', 'drySand', 'grassySand', 'road', 'meadow', 'rock', 'cliff', 'snow'] as const;

const STAND_IN: Readonly<Partial<Record<(typeof RESOLVED_PARTS)[number], readonly (typeof RESOLVED_PARTS)[number][]>>> = {
  path: ['dirt'],
  stone: ['path', 'dirt'],
  floor: ['dirt'],
  shore: ['dirt'],
  bed: ['shore', 'dirt'],
  ford: ['bed', 'shore', 'dirt'],
  seabed: ['bed', 'shore'],
  beach: ['shore'],
  wetSand: ['beach', 'shore'],
  drySand: ['beach', 'shore'],
  grassySand: ['beach', 'shore'],
  road: ['path', 'dirt'],
  rock: ['dirt'],
};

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

const getSeaParts = (catalogue: Catalogue, biome: string): Pick<GroundSet, 'seabed' | 'beach' | 'wetSand' | 'drySand' | 'grassySand'> => {
  const under = pick(catalogue, biome, ['sand', 'mud', 'riverbed'], 6, { situation: 'underWater' }).sort((a, b) => Number(b.type === 'sand') - Number(a.type === 'sand'));

  return {
    seabed: under.slice(0, 2).map((entry) => entry.name),
    beach: pick(catalogue, biome, ['sand'], 2, { situation: 'nearWater' }).map((entry) => entry.name),
    wetSand: [],
    drySand: [],
    grassySand: [],
  };
};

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
  const roads = pick(catalogue, biome, ['path', 'paved'], 3, { theme, situation: 'onPath', exclude: used });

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
    ...getSeaParts(catalogue, biome),
    road: names(roads.length ? roads : trodden),
    rock: names(pick(catalogue, biome, ['rock'], 2, { theme })),
    cliff: names(pick(catalogue, biome, ['cliff'], 5, { theme })),
    snow: biome === 'alpine' ? names(pick(catalogue, 'snow', ['snow'], 5)) : [],
    bridge: [],
    shelf: [],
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

  return { ...parts, seabed: base.seabed, beach: base.beach, wetSand: base.wetSand, drySand: base.drySand, grassySand: base.grassySand, road: base.road, bridge: [], shelf: [], id, grass };
};

export const resolveGroundSets = (
  ids: readonly string[],
  hasType: (name: string) => boolean = () => true,
  catalogue: Catalogue = getShippedCatalogue(),
  palettes: Readonly<Record<string, GroundPalette>> = GROUND_PALETTES,
): GroundSet[] => {
  const known = ids.filter((id) => GROUND_SET_IDS.includes(id));
  const chosen = (known.length ? known : [GROUND_SET_IDS[0]]).map((id) => getBiomeGroundSet(catalogue, id));

  return chosen.map((set) => {
    const grass = set.grass.filter(([name]) => hasType(name));
    const fallback = grass[0]?.[0] ?? set.grass[0]?.[0] ?? set.dirt[0] ?? 'DefaultTerrain';
    const resolved: Record<string, string[]> = {};

    for (const part of RESOLVED_PARTS) {
      const held = set[part].filter(hasType);
      const kin = STAND_IN[part]?.map((other) => resolved[other]).find((names) => names?.length && !(names.length === 1 && names[0] === fallback));

      resolved[part] = held.length ? held : part === 'snow' ? [] : (kin ?? [fallback]);
    }
    const held = { ...set, ...(resolved as unknown as Pick<GroundSet, (typeof RESOLVED_PARTS)[number]>), grass: grass.length ? grass : ([[fallback, 1]] as const) };

    return matchColours(held, catalogue, hasType, palettes[held.id]);
  });
};

const MATCHED_PARTS = [
  { part: 'dirt', types: ['dirt'], count: 4, reach: 26 },
  { part: 'shore', types: ['dirt', 'mud', 'sand'], count: 2, reach: 34 },
  { part: 'path', types: ['path', 'dirt'], count: 2, reach: 26 },
  { part: 'floor', types: ['forestFloor', 'dirt'], count: 2, reach: 28 },
  { part: 'rock', types: ['rock', 'dirt'], count: 2, reach: 28 },
] as const satisfies readonly { part: GroundPart; types: readonly TextureType[]; count: number; reach: number }[];

const CLIFF_REACH = 40;
const CLIFF_KIN = 14;

const ROAD_CONTRAST = 40;

const MOST_MOTTLE = 45;

const HARSH_GRAIN = /^(DirtMediumType2|DirtHarad02)$/i;

const SCREE_SHADE = 0.4;

const PALETTE_PARTS = ['meadow', 'dirt', 'path', 'floor', 'rock', 'cliff'] as const;

const GRASSY_LEAD = 8;

const PALETTE_WEIGHTS = [4, 3, 2, 1.5];

const applyPalette = (set: GroundSet, palette: GroundPalette | undefined, catalogue: Catalogue, hasType: (name: string) => boolean): GroundSet => {
  const barred = new Set(catalogue.textures.filter((entry) => !entry.isUsable).map((entry) => entry.name.toLowerCase()));
  const isLaid = (name: string) => hasType(name) && !barred.has(name.toLowerCase());
  if (!palette) {
    return set;
  }
  const grass = palette.grass.map((name, at): [string, number] => [name, PALETTE_WEIGHTS[at] ?? 1]).filter(([name]) => isLaid(name));
  const parts = Object.fromEntries(
    PALETTE_PARTS.map((part) => {
      const held = palette[part].filter(isLaid);

      return [part, held.length ? held : set[part]];
    }),
  ) as unknown as Pick<GroundSet, (typeof PALETTE_PARTS)[number]>;
  const paving = findBiomeProfile(set.id)?.ground.stone ? {} : { stone: parts.path, road: parts.path };

  return { ...set, ...parts, ...paving, grass: grass.length ? grass : set.grass };
};

const matchColours = (set: GroundSet, catalogue: Catalogue, hasType: (name: string) => boolean, palette: GroundPalette | undefined): GroundSet => {
  const colours = new Map(catalogue.textures.flatMap(({ name, colour }) => (colour ? [[name.toLowerCase(), colour] as const] : [])));
  const commonest = colours.get(set.grass[0][0].toLowerCase());

  if (!commonest) {
    return applyPalette(set, palette, catalogue, hasType);
  }
  const measureTo = (measure: typeof measureContrast) => (target: readonly [number, number, number], name: string): number => {
    const colour = colours.get(name.toLowerCase());

    return colour ? measure(target, colour) : Infinity;
  };
  const contrastTo = measureTo(measureContrast);
  const mismatchTo = measureTo(measureMismatch);
  const grass = set.grass.filter(([name], at) => !at || contrastTo(commonest, name) <= MOST_CONTRAST);
  const total = grass.reduce((sum, [, weight]) => sum + weight, 0);
  const base = [0, 1, 2].map((channel) => grass.reduce((sum, [name, weight]) => sum + colours.get(name.toLowerCase())![channel] * weight, 0) / total) as [number, number, number];
  const first = colours.get(set.cliff[0].toLowerCase()) ?? base;
  const rocky = set.cliff.filter((name) => {
    const colour = colours.get(name.toLowerCase());

    return !colour || colour[1] - Math.max(colour[0], colour[2]) <= GRASSY_LEAD;
  });
  const cliffs = rocky.length ? rocky : set.cliff;
  const cliff = cliffs.filter((name) => contrastTo(first, name) <= CLIFF_REACH);
  const cliffBase = colours.get((cliff[0] ?? cliffs[0]).toLowerCase()) ?? base;
  const between = base.map((channel, at) => channel + (cliffBase[at] - channel) * SCREE_SHADE) as [number, number, number];
  const biome = findBiomeProfile(set.id)?.base ?? set.id;
  const grassNames = new Set(grass.map(([name]) => name.toLowerCase()));
  const meadow = set.meadow.filter((name) => mismatchTo(base, name) <= MEADOW_REACH);
  const matched = Object.fromEntries(
    MATCHED_PARTS.map(({ part, types, count, reach }) => {
      const target = part === 'rock' ? between : base;
      const own = set[part].filter((name) => !HARSH_GRAIN.test(name) && mismatchTo(target, name) <= reach);

      if (own.length >= Math.min(count, set[part].length)) {
        return [part, own];
      }
      const others = queryTextures(catalogue, { types, biome }).filter(({ name, tones }) => hasType(name) && !HARSH_GRAIN.test(name) && !(tones && measureContrast(...tones) > MOST_MOTTLE) && !own.includes(name) && !grassNames.has(name.toLowerCase()));
      const near = others.filter(({ name }) => mismatchTo(target, name) <= reach).sort((a, b) => b.weight - a.weight);
      const names = [...own, ...near.map(({ name }) => name)].slice(0, count);

      return [part, names.length ? names : [...set[part]].sort((a, b) => mismatchTo(target, a) - mismatchTo(target, b)).slice(0, 1)];
    }),
  ) as unknown as Pick<GroundSet, (typeof MATCHED_PARTS)[number]['part']>;

  const paving = colours.get(matched.path[0].toLowerCase()) ?? base;
  const [roads, stones] = [set.road, set.stone].map((names) => names.filter((name) => contrastTo(paving, name) <= ROAD_CONTRAST));
  const pad = findBiomeProfile(set.id)?.ground.stone ? { road: roads.length ? roads : matched.path, stone: stones.length ? stones : matched.path } : { stone: matched.path, road: matched.path };

  const fitted: GroundSet = { ...set, ...matched, ...pad, ...matchSands(set, base, catalogue, colours, hasType), grass, meadow: meadow.length ? meadow : [set.grass[0][0]], cliff: cliff.length ? cliff.filter((name) => contrastTo(cliffBase, name) <= CLIFF_KIN).slice(0, 2) : cliffs.slice(0, 1), colours };
  const picked = applyPalette(fitted, palette, catalogue, hasType);
  const leading = colours.get(picked.grass[0][0].toLowerCase()) ?? base;
  const chosen = { ...picked, grass: picked.grass.filter(([name], at) => !at || !colours.has(name.toLowerCase()) || contrastTo(leading, name) <= MOST_CONTRAST) };
  const bridges = pickBridges(chosen, base, catalogue, biome, colours, hasType);

  return { ...chosen, ...bridges, ...(picked.grass === fitted.grass ? {} : { bridge: [] }), riverbeds: matchRiverbeds(chosen, base, catalogue, biome, colours, hasType) };
};

export const BRIDGED_CONTRAST = 28;

export const BRIDGE_SHARE = 0.72;
const STRANGER_COST = 1.3;

const measureWayOff = (colour: readonly [number, number, number], from: readonly [number, number, number], to: readonly [number, number, number]): number => {
  const way = from.map((channel, at) => to[at] - channel);
  const along = way.reduce((sum, channel, at) => sum + channel * (colour[at] - from[at]), 0) / Math.max(1e-6, way.reduce((sum, channel) => sum + channel ** 2, 0));
  const share = Math.min(1, Math.max(0, along));

  return measureMismatch(colour, [from[0] + way[0] * share, from[1] + way[1] * share, from[2] + way[2] * share]);
};

const NO_BRIDGE = /blue|toxic|lava|mordor|snow/i;

const pickBridges = (
  set: GroundSet,
  base: readonly [number, number, number],
  catalogue: Catalogue,
  biome: string,
  colours: ReadonlyMap<string, readonly [number, number, number]>,
  hasType: (name: string) => boolean,
): Pick<GroundSet, 'bridge' | 'shelf'> => {
  const colourOf = (name: string) => colours.get(name.toLowerCase());
  const candidates = queryTextures(catalogue, { types: ['grass', 'meadow', 'dirt', 'sand', 'forestFloor'] }).filter(({ name, weight }) => weight > 0 && hasType(name) && colourOf(name) && !NO_BRIDGE.test(name) && !HARSH_GRAIN.test(name));
  const dry = [set.dirt, set.path, set.floor, set.rock, set.shore, set.beach, set.drySand].map((names) => ({ from: base, to: colourOf(names[0]), isUnderWater: false }));
  const bridge = new Set<string>();
  const shelf = new Set<string>();

  for (const { from, to, isUnderWater } of [...dry, { from: colourOf(set.wetSand[0]), to: colourOf(set.seabed[0]), isUnderWater: true }]) {
    const contrast = from && to ? measureContrast(from, to) : 0;

    if (contrast <= BRIDGED_CONTRAST) {
      continue;
    }
    const [best] = candidates
      .filter(({ type }) => !isUnderWater || type === 'sand' || type === 'dirt')
      .map((entry) => {
        const steps = [from!, to!].map((colour) => measureMismatch(colour, colourOf(entry.name)!));
        const reach = Math.max(...[from!, to!].map((colour) => measureContrast(colour, colourOf(entry.name)!)));

        return { name: entry.name, reach, cost: (Math.max(...steps) + Math.max(0, ...(entry.tones ?? []).map((tone) => measureWayOff(tone, from!, to!)))) * (((entry.biomes as Record<string, number>)[biome] ?? 0) >= SUITED ? 1 : STRANGER_COST) };
      })
      .filter(({ reach }) => reach <= contrast * BRIDGE_SHARE)
      .sort((a, b) => a.cost - b.cost);

    if (best) {
      (isUnderWater ? shelf : bridge).add(best.name);
    }
  }
  return { bridge: [...bridge], shelf: [...shelf] };
};

const WET_SHADE: readonly [number, number, number] = [-45, -20, -8];
const DRY_SHADE: readonly [number, number, number] = [10, 22, 45];
const OVERGROWN_SHADE: readonly [number, number, number] = [-40, 0, 40];

const SAND_TINT = 24;
const SEABED_REACH = 60;

const BEACH_CONTRAST = 115;

const NO_BEACH_SAND = /blue|snow|toxic/i;

const matchSands = (
  set: GroundSet,
  base: readonly [number, number, number],
  catalogue: Catalogue,
  colours: ReadonlyMap<string, readonly [number, number, number]>,
  hasType: (name: string) => boolean,
): Partial<Pick<GroundSet, 'beach' | 'seabed' | 'wetSand' | 'drySand' | 'grassySand'>> => {
  const own = colours.get(set.beach[0].toLowerCase());

  if (!own) {
    return {};
  }
  const known = queryTextures(catalogue, { types: ['sand'] }).filter(({ name }) => hasType(name) && !NO_BEACH_SAND.test(name) && colours.has(name.toLowerCase()));
  const [milder] =
    measureContrast(base, own) > BEACH_CONTRAST
      ? known
          .filter(({ name }) => !/grass/i.test(name) && measureContrast(base, colours.get(name.toLowerCase())!) <= BEACH_CONTRAST)
          .sort((a, b) => measureMismatch(own, colours.get(a.name.toLowerCase())!) - measureMismatch(own, colours.get(b.name.toLowerCase())!))
      : [];
  const beach = milder ? [milder.name] : set.beach;
  const colour = colours.get(beach[0].toLowerCase())!;
  const shadeOf = ([red, green, blue]: readonly [number, number, number]) => (red + green + blue) / 3;
  const tintTo = (other: readonly [number, number, number]) => Math.hypot(other[0] - other[1] - colour[0] + colour[1], other[1] - other[2] - colour[1] + colour[2]);
  const sands = known.filter(({ name }) => tintTo(colours.get(name.toLowerCase())!) <= SAND_TINT);
  const find = ([least, best, most]: readonly [number, number, number], isOvergrown: boolean): string[] => {
    const cost = (name: string) => Math.abs(shadeOf(colours.get(name.toLowerCase())!) - shadeOf(colour) - best) + tintTo(colours.get(name.toLowerCase())!);
    const [found] = sands
      .map(({ name }) => name)
      .filter((name) => {
        const shade = shadeOf(colours.get(name.toLowerCase())!) - shadeOf(colour);

        return shade >= least && shade <= most && /grass/i.test(name) === isOvergrown;
      })
      .sort((a, b) => cost(a) - cost(b));

    return found ? [found] : [beach[0]];
  };
  const wetSand = find(WET_SHADE, false);
  const wet = colours.get(wetSand[0].toLowerCase())!;
  const seabed = set.seabed.filter((name) => colours.has(name.toLowerCase()) && measureContrast(wet, colours.get(name.toLowerCase())!) <= SEABED_REACH);

  return {
    beach: beach.filter((name, at) => !at || (colours.has(name.toLowerCase()) && measureContrast(colour, colours.get(name.toLowerCase())!) <= MOST_CONTRAST)),
    seabed: seabed.length ? seabed : wetSand,
    wetSand,
    drySand: find(DRY_SHADE, false),
    grassySand: find(OVERGROWN_SHADE, true),
  };
};

const RIVERBED_TYPES: Readonly<Record<BedMaterial, { types: readonly TextureType[]; name: RegExp; bank: readonly TextureType[]; bankName: RegExp }>> = {
  gravel: { types: ['riverbed', 'ford', 'rock'], name: /rock|pebble|gravel/i, bank: ['riverbed', 'rock', 'dirt'], bankName: /rock|pebble|dirt/i },
  sand: { types: ['sand', 'riverbed'], name: /sand/i, bank: ['sand'], bankName: /sand/i },
  mud: { types: ['mud', 'riverbed'], name: /mud|marsh|dirt/i, bank: ['mud', 'dirt'], bankName: /mud|marsh|dirt/i },
  rock: { types: ['riverbed', 'rock'], name: /rock/i, bank: ['rock'], bankName: /rock/i },
};

const RIVERBED_REACH = 74;
const RIVERBANK_REACH = 46;
const WET_BED = 0.86;

const matchRiverbeds = (
  set: GroundSet,
  base: readonly [number, number, number],
  catalogue: Catalogue,
  biome: string,
  colours: ReadonlyMap<string, readonly [number, number, number]>,
  hasType: (name: string) => boolean,
): NonNullable<GroundSet['riverbeds']> => {
  const isKnown = (name: string) => hasType(name) && colours.has(name.toLowerCase()) && !NO_BRIDGE.test(name) && !HARSH_GRAIN.test(name);
  const find = (types: readonly TextureType[], pattern: RegExp, target: readonly [number, number, number], reach: number): string | undefined => {
    const cost = ({ name, biomes }: TextureEntry) => measureMismatch(target, colours.get(name.toLowerCase())!) * (((biomes as Record<string, number>)[biome] ?? 0) >= SUITED ? 1 : STRANGER_COST);

    return queryTextures(catalogue, { types })
      .filter((entry) => pattern.test(entry.name) && isKnown(entry.name) && !(entry.tones && measureContrast(...entry.tones) > MOST_MOTTLE) && cost(entry) <= reach)
      .sort((a, b) => cost(a) - cost(b))[0]?.name;
  };

  return Object.fromEntries(
    (Object.keys(RIVERBED_TYPES) as BedMaterial[]).flatMap((material) => {
      const { types, name, bank, bankName } = RIVERBED_TYPES[material];
      const shore = find(bank, bankName, base, RIVERBANK_REACH) ?? set.shore[0];
      const colour = colours.get(shore.toLowerCase());
      const bed = colour && find(types, name, [colour[0] * WET_BED, colour[1] * WET_BED, colour[2] * WET_BED], RIVERBED_REACH);

      return bed ? [[material, { bed, bank: shore }] as const] : [];
    }),
  );
};

export const listGroundSetTypes = (set: GroundSet): string[] => [...new Set([...set.grass.map(([name]) => name), ...RESOLVED_PARTS.flatMap((part) => set[part]), ...set.bridge, ...set.shelf, ...Object.values(set.riverbeds ?? {}).flatMap(({ bed, bank }) => [bed, bank])])];
