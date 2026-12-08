import type { Catalogue } from './buildCatalogue';
import {
  BIOME_CLIMATES,
  CATALOGUE_BIOMES,
  OBJECT_SITUATIONS,
  OBJECT_TYPES,
  TEXTURE_SITUATIONS,
  TEXTURE_TYPES,
  getClimateHint,
  getTextureFamily,
  type CatalogueBiome,
  type CatalogueEntry,
  type ObjectEntry,
  type TextureEntry,
} from './catalogueModel';
import { l10n } from '../../../core/l10n';

export const USER_CATALOGUE_VERSION = 1;

export const MAX_USER_ENTRIES = 500;

export const USER_WEIGHT_BOUNDS = { min: 0.1, max: 10 } as const;

export const MAX_NAME_LENGTH = 200;

export interface UserAddition {
  kind: 'texture' | 'object';
  name: string;
  type: string;
  subtype?: string;
  biomes: CatalogueBiome[];
  situations: string[];
  weight: number;
}

export interface UserExclusion {
  kind: 'texture' | 'object';
  name: string;
}

export interface UserCatalogue {
  additions: UserAddition[];
  exclusions: UserExclusion[];
}

export interface StoredUserCatalogue extends UserCatalogue {
  version: number;
}

export interface ReadUserCatalogue {
  catalogue: UserCatalogue;
  skipped: number;
  capped: number;
  isNewer: boolean;
}

export const createUserCatalogue = (): UserCatalogue => ({ additions: [], exclusions: [] });

const readKind = (value: unknown): 'texture' | 'object' | undefined => (value === 'texture' || value === 'object' ? value : undefined);

const readName = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() && value.length <= MAX_NAME_LENGTH && !/[\s"]/.test(value.trim()) ? value.trim() : undefined);

export const readUserAddition = (value: unknown): UserAddition | undefined => {
  if (!value || typeof value !== 'object') {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  const kind = readKind(raw.kind);
  const name = readName(raw.name);
  const types: readonly string[] = kind === 'texture' ? TEXTURE_TYPES : OBJECT_TYPES;
  const situations: readonly string[] = kind === 'texture' ? TEXTURE_SITUATIONS : OBJECT_SITUATIONS;

  if (!kind || !name || typeof raw.type !== 'string' || !types.includes(raw.type)) {
    return undefined;
  }
  const list = (items: unknown, allowed: readonly string[]) => (Array.isArray(items) ? [...new Set(items.slice(0, 64).filter((item): item is string => typeof item === 'string' && allowed.includes(item)))] : []);
  const weight = typeof raw.weight === 'number' && Number.isFinite(raw.weight) ? Math.min(USER_WEIGHT_BOUNDS.max, Math.max(USER_WEIGHT_BOUNDS.min, raw.weight)) : 1;
  const subtype = typeof raw.subtype === 'string' && raw.subtype.length <= 40 && /^\w+$/.test(raw.subtype) ? raw.subtype : undefined;
  const biomes = list(raw.biomes, CATALOGUE_BIOMES) as CatalogueBiome[];

  return {
    kind,
    name,
    type: raw.type,
    ...(subtype ? { subtype } : {}),
    biomes: biomes.length ? biomes : [...CATALOGUE_BIOMES],
    situations: list(raw.situations, situations),
    weight,
  };
};

const readUserExclusion = (value: unknown): UserExclusion | undefined => {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const kind = readKind(raw.kind);
  const name = readName(raw.name);

  return kind && name ? { kind, name } : undefined;
};

const keepFirst = <T extends { kind: string; name: string }>(entries: T[]): T[] => {
  const seen = new Set<string>();

  return entries.filter((entry) => {
    const key = `${entry.kind}:${entry.name.toLowerCase()}`;

    return !seen.has(key) && !!seen.add(key);
  });
};

export const readUserCatalogue = (value: unknown): ReadUserCatalogue => {
  if (value === undefined || value === null) {
    return { catalogue: createUserCatalogue(), skipped: 0, capped: 0, isNewer: false };
  }
  const raw = Array.isArray(value) ? { version: 0, additions: value, exclusions: [] } : typeof value === 'object' ? (value as Record<string, unknown>) : undefined;

  if (!raw) {
    return { catalogue: createUserCatalogue(), skipped: 1, capped: 0, isNewer: false };
  }
  const additions = Array.isArray(raw.additions) ? raw.additions.slice(0, MAX_USER_ENTRIES * 2) : [];
  const exclusions = Array.isArray(raw.exclusions) ? raw.exclusions.slice(0, MAX_USER_ENTRIES * 2) : [];
  const readAdditions = additions.map(readUserAddition).filter((entry): entry is UserAddition => !!entry);
  const readExclusions = exclusions.map(readUserExclusion).filter((entry): entry is UserExclusion => !!entry);
  const version = typeof raw.version === 'number' ? raw.version : 0;

  const uniqueAdditions = keepFirst(readAdditions);
  const uniqueExclusions = keepFirst(readExclusions);
  const catalogue = { additions: uniqueAdditions.slice(0, MAX_USER_ENTRIES), exclusions: uniqueExclusions.slice(0, MAX_USER_ENTRIES) };

  return {
    catalogue,
    capped: uniqueAdditions.length - catalogue.additions.length + uniqueExclusions.length - catalogue.exclusions.length,
    skipped: additions.length - readAdditions.length + exclusions.length - readExclusions.length,
    isNewer: version > USER_CATALOGUE_VERSION,
  };
};

export const toStoredUserCatalogue = (catalogue: UserCatalogue): StoredUserCatalogue => ({ version: USER_CATALOGUE_VERSION, ...catalogue });

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);

  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 1;
};

export interface MergedCatalogue extends Catalogue {
  missing: string[];
}

export const mergeUserCatalogue = (catalogue: Catalogue, user: UserCatalogue): MergedCatalogue => {
  const excluded = new Set(user.exclusions.map((entry) => `${entry.kind}:${entry.name.toLowerCase()}`));
  const added = new Map(user.additions.map((entry) => [`${entry.kind}:${entry.name.toLowerCase()}`, entry]));
  const typical = new Map<string, number>();
  const missing: string[] = [];

  for (const entry of [...catalogue.textures, ...catalogue.objects]) {
    if (entry.evidence.some((each) => each.source === 'retail')) {
      typical.set(`${entry.kind}:${entry.type}`, 0);
    }
  }
  for (const key of typical.keys()) {
    typical.set(key, median([...catalogue.textures, ...catalogue.objects].filter((entry) => `${entry.kind}:${entry.type}` === key && entry.evidence.some((each) => each.source === 'retail')).map((entry) => entry.weight)));
  }

  const merge = <E extends CatalogueEntry>(entry: E): E => {
    const key = `${entry.kind}:${entry.name.toLowerCase()}`;
    const addition = added.get(key);

    if (excluded.has(key)) {
      return { ...entry, isUsable: false, evidence: [{ source: 'user', note: l10n.t('excluded from generation by you') }, ...entry.evidence] };
    }
    if (!addition) {
      return entry;
    }
    const biomes = Object.fromEntries(addition.biomes.map((biome) => [biome, 1])) as Partial<Record<CatalogueBiome, number>>;
    const next = {
      ...entry,
      type: addition.type,
      biomes,
      climate: addition.biomes.length ? getClimateHint(biomes) : { ...BIOME_CLIMATES.temperate },
      situations: addition.situations.length ? addition.situations : entry.situations,
      weight: Number((addition.weight * (typical.get(`${entry.kind}:${addition.type}`) ?? 1)).toFixed(3)),
      confidence: 1,
      isUsable: true,
      evidence: [{ source: 'user' as const, note: l10n.t('added by you as {0}{1}, weight {2}', addition.type, addition.subtype ? ` (${addition.subtype})` : '', addition.weight) }, ...entry.evidence],
    };

    if (entry.kind === 'object') {
      (next as unknown as ObjectEntry).subtype = addition.subtype ?? (addition.type === entry.type ? (entry as ObjectEntry).subtype : undefined);
    } else {
      (next as unknown as TextureEntry).family = getTextureFamily(entry.name);
    }
    return next as E;
  };

  const held = new Set([...catalogue.textures, ...catalogue.objects].map((entry) => `${entry.kind}:${entry.name.toLowerCase()}`));

  for (const [key, addition] of added) {
    if (!held.has(key)) {
      missing.push(addition.name);
    }
  }
  return { textures: catalogue.textures.map(merge), objects: catalogue.objects.map(merge), missing };
};
