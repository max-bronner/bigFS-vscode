import {
  DEFAULT_OBJECT_LIMITS,
  type BufferedTemplate,
  type CastleSite,
  type FarmFact,
  type MapCheckFacts,
  type ObjectLimit,
  type ObjectLimits,
} from '../../formats/map/mapCheck';
import type { SkirmishFaction } from '../../formats/map/mapSides';

const FARM_NAME = /farm|slaughter|furnace|mill|mine|mallorn|cave/i;

const MAX_FARM_CANDIDATES = 200;

const MAX_TEMPLATES = 4000;

export interface MapCheckFactSources {
  readObject(name: string): Promise<string[] | undefined>;
  readPlayerTemplate(name: string): Promise<string[] | undefined>;
  listPlayerTemplates(): string[];
  listObjectNames(): string[];
  readGameData(): Promise<string | undefined>;
  findMacro(name: string): string | undefined;
}

const stripComment = (line: string): string => line.replace(/(;|\/\/).*$/, '').trim();

const readNumber = (value: string | undefined, findMacro: (name: string) => string | undefined): number | undefined => {
  if (value === undefined) {
    return undefined;
  }
  const number = parseFloat(findMacro(value) ?? value);

  return Number.isFinite(number) ? number : undefined;
};

const readField = (lines: readonly string[], field: string): string | undefined => {
  const pattern = new RegExp(`^${field}\\s*=\\s*(\\S+)`, 'i');

  for (const line of lines) {
    const match = pattern.exec(stripComment(line));

    if (match) {
      return match[1];
    }
  }
  return undefined;
};

export const findModuleLines = (lines: readonly string[], moduleType: string): string[] | undefined => {
  const header = new RegExp(`^(Behavior|Draw|Body|ClientUpdate)\\s*=\\s*${moduleType}\\b`, 'i');
  const start = lines.findIndex((line) => header.test(stripComment(line)));

  if (start < 0) {
    return undefined;
  }
  const end = lines.findIndex((line, index) => index > start && /^End$/i.test(stripComment(line)));

  return lines.slice(start + 1, end < 0 ? lines.length : end);
};

const readKindOf = (lines: readonly string[]): Set<string> => {
  for (const line of lines) {
    const match = /^KindOf\s*=\s*(.*)$/i.exec(stripComment(line));

    if (match) {
      return new Set(match[1].split(/\s+/).map((flag) => flag.toUpperCase()));
    }
  }
  return new Set();
};

const getBufferedTemplate = (template: string, lines: readonly string[]): BufferedTemplate | undefined => {
  const tree = findModuleLines(lines, 'W3DTreeDraw');
  const prop = tree ? undefined : findModuleLines(lines, 'W3DPropDraw');
  const module = tree ?? prop;

  if (!module) {
    return undefined;
  }
  const kind = prop ? 'prop' : readKindOf(lines).has('SHRUB') ? 'shrub' : 'tree';

  return { template: template.toLowerCase(), kind, model: (readField(module, 'ModelName') ?? template).toLowerCase() };
};

export const classifyTemplates = async (
  templates: readonly string[],
  sources: Pick<MapCheckFactSources, 'readObject' | 'findMacro'>,
): Promise<Pick<MapCheckFacts, 'buffered' | 'castleSites'>> => {
  const buffered: BufferedTemplate[] = [];
  const castleSites: CastleSite[] = [];

  for (const template of templates.slice(0, MAX_TEMPLATES)) {
    const lines = await sources.readObject(template).catch(() => undefined);

    if (!lines) {
      continue;
    }
    const drawn = getBufferedTemplate(template, lines);
    const castle = findModuleLines(lines, 'CastleBehavior');
    const radius = castle && readNumber(readField(castle, 'MaxCastleRadius'), sources.findMacro);

    if (drawn) {
      buffered.push(drawn);
    }
    if (radius !== undefined && radius > 0) {
      castleSites.push({ template: template.toLowerCase(), radius });
    }
  }
  return { buffered, castleSites };
};

const readGameData = (text: string | undefined, findMacro: MapCheckFactSources['findMacro']) => {
  const lines = (text ?? '').split(/\r?\n/);

  return {
    minEdgeDistance: readNumber(readField(lines, 'MinDistFromEdgeOfMapForBuild'), findMacro),
    heightVariation: readNumber(readField(lines, 'AllowedHeightVariationForBuilding'), findMacro),
    claimCellSize: readNumber(readField(lines, 'TerrainResourceCellSize'), findMacro),
    castleRadius: readNumber(readField(lines, 'MaxCastleRadius'), findMacro),
    maxRoadSegments: readNumber(readField(lines, 'MaxRoadSegments'), findMacro),
    maxRoadTypes: readNumber(readField(lines, 'MaxRoadTypes'), findMacro),
  };
};

interface Faction {
  side: string;
  startingBuilding: string | undefined;
}

const listFactions = async (sources: MapCheckFactSources): Promise<Faction[]> => {
  const factions: Faction[] = [];

  for (const name of sources.listPlayerTemplates()) {
    const lines = await sources.readPlayerTemplate(name).catch(() => undefined);
    const side = lines && readField(lines, 'Side');

    if (lines && side && /^yes$/i.test(readField(lines, 'PlayableSide') ?? '')) {
      factions.push({ side, startingBuilding: readField(lines, 'StartingBuilding') });
    }
  }
  return factions;
};

export const listSkirmishFactions = async (sources: MapCheckFactSources): Promise<SkirmishFaction[]> => {
  const factions: SkirmishFaction[] = [];

  for (const name of sources.listPlayerTemplates()) {
    const lines = await sources.readPlayerTemplate(name).catch(() => undefined);
    const side = lines && readField(lines, 'Side');

    if (lines && side && readField(lines, 'StartingBuilding')) {
      factions.push({ faction: name, side });
    }
  }
  return factions;
};

export const readFactionSides = async (sources: MapCheckFactSources, factions: readonly string[]): Promise<Map<string, string>> => {
  const sides = new Map<string, string>();

  for (const faction of new Set(factions.filter(Boolean))) {
    const lines = await sources.readPlayerTemplate(faction).catch(() => undefined);
    const side = lines && readField(lines, 'Side');

    if (side) {
      sides.set(faction.toLowerCase(), side);
    }
  }
  return sides;
};

const readCastle = async (
  factions: readonly Faction[],
  sources: MapCheckFactSources,
): Promise<{ radius: number; template: string } | undefined> => {
  let castle: { radius: number; template: string } | undefined;

  for (const template of new Set(factions.flatMap((faction) => faction.startingBuilding ?? []))) {
    const lines = await sources.readObject(template).catch(() => undefined);
    const module = lines && findModuleLines(lines, 'CastleBehavior');
    const radius = module && readNumber(readField(module, 'MaxCastleRadius'), sources.findMacro);

    if (radius !== undefined && radius > 0 && (!castle || radius > castle.radius)) {
      castle = { radius, template };
    }
  }
  return castle;
};

const readFarms = async (factions: readonly Faction[], sources: MapCheckFactSources): Promise<FarmFact[]> => {
  const sides = new Set(factions.map((faction) => faction.side.toLowerCase()));
  const candidates = sources.listObjectNames().filter((name) => FARM_NAME.test(name)).slice(0, MAX_FARM_CANDIDATES);
  const farms: FarmFact[] = [];

  for (const template of candidates) {
    const lines = await sources.readObject(template).catch(() => undefined);
    const module = lines && findModuleLines(lines, 'TerrainResourceBehavior');
    const side = lines && readField(lines, 'Side');

    if (!module || !side || !sides.has(side.toLowerCase())) {
      continue;
    }
    const radius = readNumber(readField(module, 'Radius'), sources.findMacro);
    const income = readNumber(readField(module, 'MaxIncome'), sources.findMacro);

    if (radius !== undefined && radius > 0 && income !== undefined && income > 0) {
      farms.push({ side, template, radius });
    }
  }
  return farms;
};

export const readRuleFacts = async (sources: MapCheckFactSources): Promise<Omit<MapCheckFacts, 'buffered' | 'castleSites'>> => {
  const gameData = readGameData(await sources.readGameData().catch(() => undefined), sources.findMacro);
  const factions = await listFactions(sources);
  const castle =
    (await readCastle(factions, sources)) ??
    (gameData.castleRadius !== undefined && gameData.castleRadius > 0 ? { radius: gameData.castleRadius, template: 'GameData' } : undefined);

  return {
    minEdgeDistance: gameData.minEdgeDistance,
    heightVariation: gameData.heightVariation,
    claimCellSize: gameData.claimCellSize,
    maxRoadSegments: gameData.maxRoadSegments,
    ...(gameData.maxRoadTypes !== undefined && gameData.maxRoadTypes > 0 ? { maxRoadTypes: gameData.maxRoadTypes } : {}),
    castle,
    farms: await readFarms(factions, sources),
    skirmishFactions: await listSkirmishFactions(sources),
  };
};

export const createMapCheckFactReader = (sources: MapCheckFactSources) => {
  let rules: ReturnType<typeof readRuleFacts> | undefined;
  const classified = new Set<string>();
  const buffered: BufferedTemplate[] = [];
  const castleSites: CastleSite[] = [];

  return async (templates: readonly string[]): Promise<MapCheckFacts> => {
    rules ??= readRuleFacts(sources);
    const unread = [...new Set(templates.filter((template) => !template.startsWith('*') && !classified.has(template.toLowerCase())))];
    const found = await classifyTemplates(unread, sources);

    unread.forEach((template) => classified.add(template.toLowerCase()));
    buffered.push(...found.buffered);
    castleSites.push(...found.castleSites);
    return { ...(await rules), buffered: [...buffered], castleSites: [...castleSites] };
  };
};

export const readObjectLimits = (value: unknown): ObjectLimits => {
  const read = (key: keyof ObjectLimits, bound: keyof ObjectLimit): number => {
    const set = (value as Record<string, Record<string, unknown> | undefined> | undefined)?.[key]?.[bound];

    return typeof set === 'number' && Number.isFinite(set) && set > 0 ? set : DEFAULT_OBJECT_LIMITS[key][bound];
  };

  return Object.fromEntries(
    (Object.keys(DEFAULT_OBJECT_LIMITS) as (keyof ObjectLimits)[]).map((key) => [key, { soft: read(key, 'soft'), hard: read(key, 'hard') }]),
  ) as unknown as ObjectLimits;
};
