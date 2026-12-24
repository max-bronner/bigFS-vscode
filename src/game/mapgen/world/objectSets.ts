import type { DrawBufferKind } from '../../../formats/map/mapCheck';
import type { PlannedObject } from '../../../formats/map/mapBuilder';
import { queryObjects, type Catalogue } from '../catalogue/buildCatalogue';
import { getBiomeScore, type ObjectEntry, type ObjectSituation, type ObjectType } from '../catalogue/catalogueModel';
import { getShippedCatalogue } from '../catalogue/shippedCatalogue';
import { BIOME_IDS, BIOME_PROFILES, findBiomeProfile, type SetRole } from '../biomes/biomeProfiles';
import { createRandom } from '../noise';
import { DRESSING_TEMPLATES } from './dressingTemplates';
import { SCENE_TEMPLATES, WANDER_POINT } from './sceneKits';
import { GUSH_TEMPLATES, SPRAY_PROXIES } from './sprayIni';

export type ObjectRole =
  | 'tree'
  | 'deadTree'
  | 'undergrowth'
  | 'reed'
  | 'rock'
  | 'waterStone'
  | 'ruin'
  | 'house'
  | 'camp'
  | 'fishing'
  | 'lumber'
  | 'field'
  | 'tower'
  | 'spray'
  | 'critter'
  | 'sound'
  | 'creep'
  | 'capture'
  | 'flag'
  | 'waterLife'
  | 'footprint'
  | 'farmMarker'
  | 'flock'
  | 'bones';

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

export type CaptureBuilding = 'outpost' | 'signalFire' | 'inn' | 'harbour';

export type SharedObject = 'farm' | 'fish' | 'duck' | 'ripples' | 'footprints' | 'flag' | CaptureBuilding;

export const SHARED_OBJECTS: readonly SharedObject[] = ['farm', 'fish', 'duck', 'ripples', 'footprints', 'flag', 'outpost', 'signalFire', 'inn', 'harbour'];

const SHARED_KINDS: Readonly<Record<SharedObject, { type: ObjectType; subtype?: string; name?: RegExp }>> = {
  farm: { type: 'marker', subtype: 'farm' },
  fish: { type: 'waterLife', subtype: 'fish' },
  duck: { type: 'waterLife', subtype: 'bird' },
  ripples: { type: 'waterLife', subtype: 'ripple' },
  footprints: { type: 'prop', subtype: 'decal' },
  flag: { type: 'flag' },
  outpost: { type: 'capture', name: /outpost/i },
  signalFire: { type: 'capture', name: /signal_?fire/i },
  inn: { type: 'capture', name: /^inn|inn$/i },
  harbour: { type: 'capture', name: /ship_?wright|harbou?r/i },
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
  scenery: Readonly<Record<string, ResolvedName>>;
}

export const BIRD_EMITTER = 'BirdEmitter';

const AMBIENCE_TEMPLATES: readonly string[] = [...new Set([...BIOME_PROFILES.map((profile) => profile.stream), BIRD_EMITTER])];

export const ROLE_COUNTS: Readonly<Record<SetRole, number>> = { tree: 12, deadTree: 4, undergrowth: 8, reed: 4, rock: 6, waterStone: 3, ruin: 6, critter: 3, sound: 6, creep: 4, capture: 3 };

const POOL_COUNTS: Readonly<Partial<Record<SetRole, number>>> = { tree: 20, deadTree: 7, undergrowth: 24, rock: 16, sound: 14 };

const STAPLE_SHARE = 1 / 3;

const MIN_DRAWN_WEIGHT = 1;

const BOUND_TEMPLATES: readonly { pattern: RegExp; homes: readonly string[] }[] = [
  { pattern: /snowy|^GrassEregion/i, homes: ['snow', 'alpine'] },
  { pattern: /mordor|minasmorgul/i, homes: ['wasteland'] },
  { pattern: /^(Tree)?(Mirkwood|Lothlorien|Harlindon|Forlindon|Shire)|^(ElvenWood|ShrubShireHedge|PBFangorn|CornStalk|CINE_|PTFramvg)/i, homes: [] },
  { pattern: /^(RockBig|RockGreyThrown|GenericThrowableRock|EntThrown)|NoExtents$|LowLOD/i, homes: [] },
];

const PLACE_BOUND_SOUNDS = /^(AmbStream_|Amb_(Water|OceanWaves|SwampRonks|Dog|CampFoley|HumanWalla|Village|HissSteam))/i;

const MIN_HARVESTABLE = 4;

const DEAD_WOOD_SHARE = 0.5;

const RUINS_FIRST = 4;

const SUITED = 0.5;

const toWeighted = (entries: readonly ObjectEntry[], biome: string): WeightedName[] => {
  const best = Math.max(...entries.map((entry) => getBiomeScore(entry, biome)), 1e-9);

  return entries.map((entry) => ({ template: entry.name, weight: Number(Math.max(0.5, (getBiomeScore(entry, biome) / best) * 4).toFixed(2)) }));
};

const getPoolCount = (role: SetRole): number => POOL_COUNTS[role] ?? ROLE_COUNTS[role];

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
    critter: find(['critter'], (entry) => entry.name.toLowerCase() !== WANDER_POINT.toLowerCase()),
    sound: find(['sound'], (entry) => !PLACE_BOUND_SOUNDS.test(entry.name)),
    creep: find(['lair']),
    capture: find(['capture']),
  };

  const ruins = lists.ruin.filter((entry) => entry.type === 'ruin');
  const props = lists.ruin.filter((entry) => entry.type !== 'ruin');
  const offer = (role: SetRole) => {
    const isOffered = ({ name }: ObjectEntry) => BOUND_TEMPLATES.every(({ pattern, homes }) => !pattern.test(name) || homes.includes(biome));
    const staples = lists[role].slice(0, ROLE_COUNTS[role]);
    const others = lists[role].slice(ROLE_COUNTS[role]).filter(isOffered);

    return [...staples, ...others].slice(0, getPoolCount(role));
  };
  const weighted = Object.fromEntries(SET_ROLES.map((role) => [role, toWeighted(offer(role), biome)])) as unknown as ObjectSet;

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
        return [role, toPlacedWeights(entries).slice(0, getPoolCount(role))];
      }
      const harvestable = entries.filter((entry) => entry.isHarvestable);
      const trees = toPlacedWeights([...harvestable, ...entries.filter((entry) => !entry.isHarvestable)]);
      const borrowed = harvestable.length < MIN_HARVESTABLE ? base.tree.filter((entry) => facts.get(entry.template.toLowerCase())?.isHarvestable && !trees.some((each) => each.template === entry.template)) : [];

      return [role, [...trees.slice(0, getPoolCount('tree') - Math.min(borrowed.length, MIN_HARVESTABLE)), ...borrowed.slice(0, MIN_HARVESTABLE)]];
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
      return [role, list.slice(0, getPoolCount(role))];
    }),
  ) as unknown as ObjectSet;
};

export const getCatalogueSharedObjects = (catalogue: Catalogue): Partial<Record<SharedObject, string>> =>
  Object.fromEntries(
    SHARED_OBJECTS.flatMap((key) => {
      const { type, subtype, name } = SHARED_KINDS[key];
      const [entry] = queryObjects(catalogue, { types: [type] })
        .filter((each) => (subtype === undefined || each.subtype === subtype) && (!name || name.test(each.name)))
        .sort((a, b) => b.weight - a.weight);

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
    ...SCENE_TEMPLATES,
    ...DRESSING_TEMPLATES,
    ...SPRAY_PROXIES,
    ...GUSH_TEMPLATES,
    ...AMBIENCE_TEMPLATES,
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
  const scenery = Object.fromEntries(resolve([...SCENE_TEMPLATES, ...DRESSING_TEMPLATES, ...SPRAY_PROXIES, ...GUSH_TEMPLATES, ...AMBIENCE_TEMPLATES].map((template) => ({ template, weight: 1 }))).map((found) => [found.template.toLowerCase(), found]));

  return { sets, shared, scenery };
};

export const drawObjectSets = (objects: ResolvedObjectSets, seed: number): ResolvedObjectSets => ({
  ...objects,
  sets: objects.sets.map((set) => {
    const drawn = { ...set };

    for (const role of Object.keys(POOL_COUNTS) as SetRole[]) {
      const count = ROLE_COUNTS[role];

      if (set[role].length <= count) {
        continue;
      }
      const random = createRandom(seed, 0xd4a0 + BIOME_IDS.indexOf(set.id) * SET_ROLES.length + SET_ROLES.indexOf(role));
      const staples = Math.ceil(count * STAPLE_SHARE);
      const others = set[role]
        .slice(staples)
        .map((entry) => ({ entry, key: random.next() ** (1 / entry.weight) }))
        .sort((a, b) => b.key - a.key)
        .slice(0, count - staples)
        .map(({ entry }) => ({ ...entry, weight: Math.max(MIN_DRAWN_WEIGHT, entry.weight) }));

      drawn[role] = [...set[role].slice(0, staples), ...others];
    }
    return drawn;
  }),
});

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
