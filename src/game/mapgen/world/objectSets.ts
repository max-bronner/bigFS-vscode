import type { DrawBufferKind } from '../../../formats/map/mapCheck';
import type { PlannedObject } from '../../../formats/map/mapBuilder';
import { queryObjects, type Catalogue } from '../catalogue/buildCatalogue';
import { getBiomeScore, type ObjectEntry, type ObjectSituation, type ObjectType } from '../catalogue/catalogueModel';
import { getShippedCatalogue } from '../catalogue/shippedCatalogue';
import { BIOME_IDS, findBiomeProfile, type SetRole } from '../biomes/biomeProfiles';

export type ObjectRole =
  | 'tree'
  | 'deadTree'
  | 'undergrowth'
  | 'reed'
  | 'rock'
  | 'waterStone'
  | 'ruin'
  | 'critter'
  | 'sound'
  | 'creep'
  | 'capture'
  | 'flag'
  | 'waterLife'
  | 'footprint'
  | 'farmMarker';

export const CIVILIAN_OWNER = 'PlyrCivilian/teamPlyrCivilian';

export const CREEP_OWNER = 'PlyrCreeps/teamPlyrCreeps';

export const CAPTURE_OWNER = 'PlyrNeutral/teamPlyrNeutral';

export interface WorldObject extends PlannedObject {
  role: ObjectRole;
  isHarvestable?: boolean;
}

export interface WeightedName {
  template: string;
  weight: number;
}

export type { SetRole };

export type ObjectSet = Record<SetRole, readonly WeightedName[]>;

export const SET_ROLES: readonly SetRole[] = ['tree', 'deadTree', 'undergrowth', 'reed', 'rock', 'waterStone', 'ruin', 'critter', 'sound', 'creep', 'capture'];

export type SharedObject = 'farm' | 'fish' | 'duck' | 'ripples' | 'footprints' | 'flag';

export const SHARED_OBJECTS: readonly SharedObject[] = ['farm', 'fish', 'duck', 'ripples', 'footprints', 'flag'];

const SHARED_KINDS: Readonly<Record<SharedObject, { type: ObjectType; subtype?: string }>> = {
  farm: { type: 'marker', subtype: 'farm' },
  fish: { type: 'waterLife', subtype: 'fish' },
  duck: { type: 'waterLife', subtype: 'bird' },
  ripples: { type: 'waterLife', subtype: 'ripple' },
  footprints: { type: 'prop', subtype: 'decal' },
  flag: { type: 'flag' },
};

export type TemplateFacts = (template: string) => { buffer: DrawBufferKind | undefined; model: string; isHarvestable: boolean } | undefined;

export interface ResolvedName extends WeightedName {
  buffer: DrawBufferKind | undefined;
  model: string;
  isHarvestable: boolean;
}

export type ResolvedObjectSet = { id: string } & Record<SetRole, ResolvedName[]>;

export interface ResolvedObjectSets {
  sets: ResolvedObjectSet[];
  shared: Partial<Record<SharedObject, ResolvedName>>;
}

const ROLE_COUNTS: Readonly<Record<SetRole, number>> = { tree: 12, deadTree: 4, undergrowth: 8, reed: 4, rock: 6, waterStone: 3, ruin: 6, critter: 3, sound: 3, creep: 4, capture: 3 };

const MIN_HARVESTABLE = 4;

const DEAD_WOOD_SHARE = 0.5;

const RUINS_FIRST = 4;

const SUITED = 0.5;

const toWeighted = (entries: readonly ObjectEntry[], biome: string): WeightedName[] => {
  const best = Math.max(...entries.map((entry) => getBiomeScore(entry, biome)), 1e-9);

  return entries.map((entry) => ({ template: entry.name, weight: Number(Math.max(0.5, (getBiomeScore(entry, biome) / best) * 4).toFixed(2)) }));
};

export const getCatalogueObjectSet = (catalogue: Catalogue, biome: string): ObjectSet => {
  const find = (types: readonly ObjectType[], filter: (entry: ObjectEntry) => boolean = () => true, situation?: ObjectSituation) =>
    queryObjects(catalogue, { types, biome, situation }).filter((entry) => ((entry.biomes as Record<string, number>)[biome] ?? 0) >= SUITED && filter(entry));
  const living = find(['tree'], (entry) => entry.subtype !== 'dead');
  const harvestable = living.filter((entry) => entry.isHarvestable);
  const dead = find(['tree'], (entry) => entry.subtype === 'dead');
  const total = (entries: readonly ObjectEntry[]) => entries.reduce((sum, entry) => sum + getBiomeScore(entry, biome), 0);
  const isDeadWood = total(dead) >= total(living) * DEAD_WOOD_SHARE;
  const trees = (harvestable.length >= MIN_HARVESTABLE && !isDeadWood ? harvestable : [...living, ...dead].filter((entry) => entry.isHarvestable || harvestable.length < MIN_HARVESTABLE)).sort(
    (a, b) => getBiomeScore(b, biome) - getBiomeScore(a, biome),
  );
  const rocks = find(['rock', 'boulder'], (entry) => !(entry.situations.length === 1 && entry.situations[0] === 'inWater'));
  const waterStones = find(['rock', 'boulder', 'cliffRock'], (entry) => entry.situations.includes('inWater') || entry.situations.includes('waterEdge'));
  const lists: Record<SetRole, ObjectEntry[]> = {
    tree: trees,
    deadTree: dead.filter((entry) => !trees.includes(entry)),
    undergrowth: find(['shrub', 'grass']),
    reed: find(['reed']),
    rock: rocks,
    waterStone: waterStones.length ? waterStones : rocks.slice(0, 2),
    ruin: [...find(['ruin']).slice(0, RUINS_FIRST), ...find(['prop'], (entry) => entry.subtype === undefined && !(entry.situations.length === 1 && entry.situations[0] === 'base'))],
    critter: find(['critter']),
    sound: find(['sound']),
    creep: find(['lair']),
    capture: find(['capture']),
  };

  const ruins = lists.ruin.filter((entry) => entry.type === 'ruin');
  const props = lists.ruin.filter((entry) => entry.type !== 'ruin');
  const weighted = Object.fromEntries(SET_ROLES.map((role) => [role, toWeighted(lists[role].slice(0, ROLE_COUNTS[role]), biome)])) as unknown as ObjectSet;

  return {
    ...weighted,
    ruin: [...toWeighted(ruins, biome), ...toWeighted(props, biome).map((entry) => ({ ...entry, weight: entry.weight / 2 }))].slice(0, ROLE_COUNTS.ruin),
  };
};

const BIOME_FALLBACKS: Readonly<Record<string, readonly string[]>> = {
  temperate: ['woodland', 'dry'],
  woodland: ['temperate'],
  dry: ['temperate'],
  alpine: ['snow', 'temperate'],
  snow: ['alpine'],
  wasteland: ['dry'],
};

const MIN_ROLE_TEMPLATES = 2;

const ROLE_TYPES: Readonly<Record<SetRole, readonly ObjectType[]>> = {
  tree: ['tree'],
  deadTree: ['tree'],
  undergrowth: ['shrub', 'grass'],
  reed: ['reed'],
  rock: ['rock', 'boulder'],
  waterStone: ['rock', 'boulder', 'cliffRock'],
  ruin: ['ruin', 'prop'],
  critter: ['critter'],
  sound: ['sound'],
  creep: ['lair'],
  capture: ['capture'],
};

const toPlacedWeights = (entries: readonly ObjectEntry[]): WeightedName[] => {
  const best = Math.max(...entries.map((entry) => entry.weight), 1e-9);

  return entries.map((entry) => ({ template: entry.name, weight: Number(Math.max(0.5, (entry.weight / best) * 4).toFixed(2)) }));
};

const getBiomeObjectSet = (catalogue: Catalogue, id: string): ObjectSet => {
  const profile = findBiomeProfile(id);
  const base = getFilledObjectSet(catalogue, profile?.base ?? id);

  if (!profile) {
    return base;
  }
  const facts = new Map(catalogue.objects.map((entry) => [entry.name.toLowerCase(), entry]));
  const own = (role: SetRole): ObjectEntry[] => {
    const pattern = profile.objects[role];

    return pattern ? queryObjects(catalogue, { types: ROLE_TYPES[role] }).filter((entry) => pattern.test(entry.name)) : [];
  };

  return Object.fromEntries(
    SET_ROLES.map((role) => {
      const entries = own(role);

      if (!entries.length) {
        return [role, base[role]];
      }
      if (role !== 'tree') {
        return [role, toPlacedWeights(entries).slice(0, ROLE_COUNTS[role])];
      }
      const harvestable = entries.filter((entry) => entry.isHarvestable);
      const trees = toPlacedWeights([...harvestable, ...entries.filter((entry) => !entry.isHarvestable)]);
      const borrowed = harvestable.length < MIN_HARVESTABLE ? base.tree.filter((entry) => facts.get(entry.template.toLowerCase())?.isHarvestable && !trees.some((each) => each.template === entry.template)) : [];

      return [role, [...trees.slice(0, ROLE_COUNTS.tree - Math.min(borrowed.length, MIN_HARVESTABLE)), ...borrowed.slice(0, MIN_HARVESTABLE)]];
    }),
  ) as unknown as ObjectSet;
};

const getFilledObjectSet = (catalogue: Catalogue, biome: string): ObjectSet => {
  const own = getCatalogueObjectSet(catalogue, biome);
  const borrowed = (BIOME_FALLBACKS[biome] ?? []).map((next) => getCatalogueObjectSet(catalogue, next));

  return Object.fromEntries(
    SET_ROLES.map((role) => {
      let list = [...own[role]];

      for (const set of borrowed) {
        if (list.length >= MIN_ROLE_TEMPLATES) {
          break;
        }
        list = [...list, ...set[role].filter((entry) => !list.some((each) => each.template === entry.template)).map((entry) => ({ ...entry, weight: Math.min(entry.weight, 1) }))];
      }
      return [role, list.slice(0, ROLE_COUNTS[role])];
    }),
  ) as unknown as ObjectSet;
};

export const getCatalogueSharedObjects = (catalogue: Catalogue): Partial<Record<SharedObject, string>> =>
  Object.fromEntries(
    SHARED_OBJECTS.flatMap((key) => {
      const { type, subtype } = SHARED_KINDS[key];
      const [entry] = queryObjects(catalogue, { types: [type] }).filter((each) => subtype === undefined || each.subtype === subtype);

      return entry ? [[key, entry.name]] : [];
    }),
  );

export const listObjectTemplates = (catalogue: Catalogue = getShippedCatalogue()): string[] => [
  ...new Set([
    ...BIOME_IDS.flatMap((biome) => {
      const set = getBiomeObjectSet(catalogue, biome);

      return SET_ROLES.flatMap((role) => set[role].map(({ template }) => template));
    }),
    ...Object.values(getCatalogueSharedObjects(catalogue)),
  ]),
];

export const resolveObjectSets = (ids: readonly string[], facts: TemplateFacts, catalogue: Catalogue = getShippedCatalogue()): ResolvedObjectSets => {
  const resolve = (entries: readonly WeightedName[]) =>
    entries.flatMap((entry): ResolvedName[] => {
      const found = facts(entry.template);

      return found ? [{ ...entry, ...found }] : [];
    });
  const sets = ids.map((id) => {
    const set = getBiomeObjectSet(catalogue, id);

    return Object.fromEntries([['id', id], ...SET_ROLES.map((role) => [role, resolve(set[role])])]) as ResolvedObjectSet;
  });
  const shared: ResolvedObjectSets['shared'] = {};

  for (const [key, template] of Object.entries(getCatalogueSharedObjects(catalogue)) as [SharedObject, string][]) {
    const [found] = resolve([{ template, weight: 1 }]);

    if (found) {
      shared[key] = found;
    }
  }
  return { sets, shared };
};

export const getCatalogueFacts = (catalogue: Catalogue): TemplateFacts => {
  const byName = new Map(catalogue.objects.map((entry) => [entry.name.toLowerCase(), entry]));

  return (template) => {
    const entry = byName.get(template.toLowerCase());

    return entry && { buffer: entry.buffer, model: entry.model ?? template.toLowerCase(), isHarvestable: entry.isHarvestable };
  };
};

export const getShippedFacts: TemplateFacts = (template) => (shippedFacts ??= getCatalogueFacts(getShippedCatalogue()))(template);

let shippedFacts: TemplateFacts | undefined;

export const getShippedObjectSets = (ids: readonly string[]): ResolvedObjectSets => resolveObjectSets(ids, getShippedFacts);
