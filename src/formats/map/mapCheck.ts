import type { DictValue, MapWaypointLink } from './mapFile';
import { countRoads, DEFAULT_MAX_ROAD_TYPES } from './mapRoads';
import { MAX_SIDES, MP_POSITION_COUNT, getPlayerNumber, type SkirmishFaction } from './mapSides';
import { BORDER, CELL_SIZE, CLIFF, WET, isPassable, readGround, type GroundHeights, type GroundWater, type MapGround } from './mapGround';
import { l10n } from '../../core/l10n';
import { formatCount } from '../../core/messages';

export const MAX_TEXTURE_TILES = 3095;

export const FALLBACK_CASTLE_RADIUS = 280;

export const FARM_SHARE = 0.9;

export const MAX_MAP_CELLS = 1500;

export const WORLDBUILDER_MAP_CELLS = 600;

export const WORLDBUILDER_BORDER = 80;

const FEWEST_FARMS = 3;

const FOOTPRINT_SIZE = 40;

const ESCAPE_RINGS = 5;

const WAYPOINT_TEMPLATE = '*waypoints/waypoint';
const ROAD_START_FLAG = 0x2;
const ROAD_END_FLAG = 0x4;

const MAX_STARTS = 8;

const START_NAME = /^Player_(\d+)_Start$/i;

export interface CheckedObject {
  x: number;
  y: number;
  template: string;
  flags: number;
  properties: readonly { key: string; value: DictValue }[];
}

export interface CheckedArea {
  name: string;
  points: readonly [number, number][];
}

export interface MapCheckInput {
  objects: readonly CheckedObject[];
  waypointLinks: readonly MapWaypointLink[];
  triggerAreas: readonly CheckedArea[];
  scriptListCount: number;
  heights: GroundHeights | undefined;
  water: readonly GroundWater[];
  textureTileCount: number | undefined;
  missingTextures: readonly string[];
  players?: readonly string[];
  mpPositionCount?: number;
}

export interface FarmFact {
  side: string;
  template: string;
  radius: number;
}

export type DrawBufferKind = 'tree' | 'shrub' | 'prop';

export interface BufferedTemplate {
  template: string;
  kind: DrawBufferKind;
  model: string;
}

export interface CastleSite {
  template: string;
  radius: number;
}

export interface MapCheckFacts {
  buffered: readonly BufferedTemplate[];
  castleSites: readonly CastleSite[];
  minEdgeDistance: number | undefined;
  heightVariation: number | undefined;
  claimCellSize: number | undefined;
  maxRoadSegments: number | undefined;
  maxRoadTypes?: number;
  castle: { radius: number; template: string } | undefined;
  farms: readonly FarmFact[];
  skirmishFactions?: readonly SkirmishFaction[];
}

export interface ObjectLimit {
  soft: number;
  hard: number;
}

export interface ObjectLimits {
  total: ObjectLimit;
  trees: ObjectLimit;
  shrubs: ObjectLimit;
  props: ObjectLimit;
  treeModels: ObjectLimit;
  shrubModels: ObjectLimit;
  propModels: ObjectLimit;
  roadSegments: ObjectLimit;
  waypoints: ObjectLimit;
  scriptLists: ObjectLimit;
}

export const DEFAULT_OBJECT_LIMITS: ObjectLimits = {
  total: { soft: 4000, hard: 5000 },
  trees: { soft: 1000, hard: 1200 },
  shrubs: { soft: 1800, hard: 2000 },
  props: { soft: 3500, hard: 4000 },
  treeModels: { soft: 56, hard: 64 },
  shrubModels: { soft: 56, hard: 64 },
  propModels: { soft: 84, hard: 96 },
  roadSegments: { soft: 3000, hard: 4000 },
  waypoints: { soft: 16000, hard: 16000 },
  scriptLists: { soft: 20, hard: 20 },
};

export const COUNTED: readonly (readonly [keyof ObjectLimits, string])[] = [
  ['total', l10n.t('Objects')],
  ['trees', l10n.t('Trees')],
  ['shrubs', l10n.t('Shrubs')],
  ['props', l10n.t('Props')],
  ['treeModels', l10n.t('Tree models')],
  ['shrubModels', l10n.t('Shrub models')],
  ['propModels', l10n.t('Prop models')],
  ['roadSegments', l10n.t('Road segments')],
  ['waypoints', l10n.t('Waypoints')],
  ['scriptLists', l10n.t('Script lists')],
];

export type ObjectCounts = Record<'total' | 'roadSegments' | 'waypoints' | 'scriptLists', number> &
  Record<'trees' | 'shrubs' | 'props' | 'treeModels' | 'shrubModels' | 'propModels', number | undefined>;

export type FindingSeverity = 'error' | 'warning' | 'note';

export interface MapFinding {
  severity: FindingSeverity;
  message: string;
  at?: [number, number];
}

export interface MapCheckReport {
  counts: ObjectCounts;
  limits: ObjectLimits;
  findings: MapFinding[];
}

const GAME_DATA_DEFAULTS = { minEdgeDistance: 30, heightVariation: 10, claimCellSize: 20 };

const SEVERITY_ORDER: Record<FindingSeverity, number> = { error: 0, warning: 1, note: 2 };

const formatNumber = (value: number): string => value.toLocaleString('en-US');

const getProperty = (object: CheckedObject, key: string): DictValue | undefined =>
  object.properties.find((entry) => entry.key === key)?.value;

const isWaypoint = (object: CheckedObject): boolean => object.template.toLowerCase() === WAYPOINT_TEMPLATE;

const getWaypointName = (object: CheckedObject): string => {
  const value = getProperty(object, 'waypointName');

  return value && typeof value.value === 'string' ? value.value : '';
};

const getWaypointId = (object: CheckedObject): number | undefined => {
  const value = getProperty(object, 'waypointID');

  return value && typeof value.value === 'number' ? value.value : undefined;
};

const isRoadPoint = (object: CheckedObject): boolean => (object.flags & (ROAD_START_FLAG | ROAD_END_FLAG)) !== 0;

export const countObjects = (
  objects: readonly CheckedObject[],
  facts?: Pick<MapCheckFacts, 'buffered'>,
  scriptListCount = 0,
): ObjectCounts => {
  const buffered = new Map(facts?.buffered.map((entry) => [entry.template, entry]));
  const instances = { tree: 0, shrub: 0, prop: 0 };
  const models = { tree: new Set<string>(), shrub: new Set<string>(), prop: new Set<string>() };
  let total = 0;
  let roadSegments = 0;
  let waypoints = 0;

  objects.forEach((object, index) => {
    if (isWaypoint(object)) {
      waypoints++;
    } else if (isRoadPoint(object)) {
      if (object.flags & ROAD_START_FLAG && (objects[index + 1]?.flags ?? 0) & ROAD_END_FLAG) {
        roadSegments++;
      }
    } else {
      total++;
      const entry = buffered.get(object.template.toLowerCase());

      if (entry) {
        instances[entry.kind]++;
        models[entry.kind].add(entry.model);
      }
    }
  });
  const known = (count: number) => (facts ? count : undefined);

  return {
    total,
    trees: known(instances.tree),
    shrubs: known(instances.shrub),
    props: known(instances.prop),
    treeModels: known(models.tree.size),
    shrubModels: known(models.shrub.size),
    propModels: known(models.prop.size),
    roadSegments,
    waypoints,
    scriptLists: scriptListCount,
  };
};

const applyGameDataLimits = (limits: ObjectLimits, facts: MapCheckFacts | undefined): ObjectLimits => {
  const roads = facts?.maxRoadSegments;

  return roads !== undefined && roads > 0
    ? { ...limits, roadSegments: { soft: Math.min(limits.roadSegments.soft, roads), hard: roads } }
    : limits;
};

const checkLimits = (counts: ObjectCounts, limits: ObjectLimits): MapFinding[] =>
  COUNTED.flatMap(([key, label]): MapFinding[] => {
    const count = counts[key];
    const limit = limits[key];

    if (count === undefined) {
      return [];
    }
    if (count > limit.hard) {
      return [{ severity: 'error', message: l10n.t('{0}: {1}, over the hard limit of {2}', label, formatNumber(count), formatNumber(limit.hard)) }];
    }
    if (count > limit.soft) {
      return [{ severity: 'warning', message: l10n.t('{0}: {1}, over the soft limit of {2}', label, formatNumber(count), formatNumber(limit.soft)) }];
    }
    return [];
  });

const checkRoadTypes = (objects: readonly CheckedObject[], facts: MapCheckFacts | undefined): MapFinding[] => {
  const { types } = countRoads(objects);
  const limit = facts?.maxRoadTypes ?? DEFAULT_MAX_ROAD_TYPES;

  return types.size > limit
    ? [{ severity: 'error', message: l10n.t('Road types: {0}, over the {1} the game loads (MaxRoadTypes)', formatNumber(types.size), formatNumber(limit)) }]
    : [];
};

interface Start {
  number: number;
  name: string;
  x: number;
  y: number;
}

const listStarts = (objects: readonly CheckedObject[]): { starts: Start[]; findings: MapFinding[] } => {
  const byNumber = new Map<number, Start>();
  const findings: MapFinding[] = [];

  for (const object of objects) {
    const name = isWaypoint(object) ? getWaypointName(object) : '';
    const match = START_NAME.exec(name);

    if (!match) {
      continue;
    }
    const number = Number(match[1]);

    if (byNumber.has(number)) {
      findings.push({ severity: 'warning', message: l10n.t('{0} is placed twice; the game uses one', name), at: [object.x, object.y] });
      continue;
    }
    byNumber.set(number, { number, name, x: object.x, y: object.y });
  }
  return { starts: [...byNumber.values()].sort((a, b) => a.number - b.number), findings };
};

const checkStarts = (starts: readonly Start[], ground: MapGround | undefined, minEdgeDistance: number): MapFinding[] => {
  const findings: MapFinding[] = [];

  if (starts.length < 2) {
    findings.push({
      severity: 'note',
      message: l10n.t('{0}: not skirmish-playable yet, as skirmish needs Player_1_Start and Player_2_Start', starts.length === 1 ? l10n.t('Only one start') : l10n.t('No start')),
      at: starts[0] && [starts[0].x, starts[0].y],
    });
  }
  const numbers = new Set(starts.map((start) => start.number));
  const highest = Math.min(Math.max(0, ...numbers), MAX_STARTS);

  for (let number = 1; number < highest; number++) {
    if (!numbers.has(number)) {
      findings.push({ severity: 'error', message: l10n.t('Player_{0}_Start is missing: the starts must run from Player_1_Start without a gap', number) });
    }
  }
  for (const start of starts) {
    if (start.number < 1 || start.number > MAX_STARTS) {
      findings.push({ severity: 'warning', message: l10n.t('{0}: the game reads Player_1_Start to Player_{1}_Start only', start.name, MAX_STARTS), at: [start.x, start.y] });
    }
    if (!ground) {
      continue;
    }
    const distance = ground.getEdgeDistance(start.x, start.y);

    if (distance < 0) {
      findings.push({ severity: 'error', message: l10n.t('{0} is outside the playable area', start.name), at: [start.x, start.y] });
    } else if (distance < minEdgeDistance) {
      findings.push({
        severity: 'error',
        message: l10n.t('{0} is {1} from the playable edge; nothing is built within {2}', start.name, Math.round(distance), minEdgeDistance),
        at: [start.x, start.y],
      });
    }
  }
  return findings;
};


const checkPlayers = (input: MapCheckInput, starts: readonly Start[]): MapFinding[] => {
  const findings: MapFinding[] = [];
  const players = input.players;

  if (!players) {
    return findings;
  }
  if (players.length > MAX_SIDES) {
    findings.push({ severity: 'error', message: l10n.t('{0} players: the game reads up to {1}', players.length, MAX_SIDES) });
  }

  const placeholders = new Set(players.flatMap((name) => getPlayerNumber(name) ?? []));
  const numbers = new Set(starts.map((start) => start.number));

  for (const start of starts) {
    if (start.number >= 1 && start.number <= MAX_STARTS && !placeholders.has(start.number)) {
      findings.push({
        severity: 'note',
        message: l10n.t('{0} has no player Player_{1}: Add skirmish players adds it', start.name, start.number),
        at: [start.x, start.y],
      });
    }
  }
  for (const number of [...placeholders].sort((a, b) => a - b)) {
    if (number >= 1 && number <= MAX_STARTS && !numbers.has(number)) {
      findings.push({ severity: 'note', message: l10n.t('Player_{0} has no start: place Player_{1}_Start', number, number) });
    }
  }
  if (starts.length >= 2 && !players.some((name) => name.toLowerCase() === 'plyrcreeps')) {
    findings.push({ severity: 'note', message: l10n.t('No player PlyrCreeps, which the creeps belong to: Add skirmish players adds it') });
  }
  if (starts.length >= 2 && input.mpPositionCount !== undefined && input.mpPositionCount < MP_POSITION_COUNT) {
    findings.push({
      severity: 'warning',
      message: l10n.t('{0}; every shipped map holds {1}: Add skirmish players fills it', input.mpPositionCount ? l10n.t('MPPositionList holds {0} records', input.mpPositionCount) : l10n.t('No MPPositionList'), MP_POSITION_COUNT),
    });
  }
  return findings;
};

const GOLLUM_SPAWN_NAME = /^SpawnPoint_SkirmishGollum_\d+$/i;

const checkGollumSpawns = (input: MapCheckInput, starts: readonly Start[]): MapFinding[] =>
  starts.length >= 2 &&
  !input.objects.some((object) => GOLLUM_SPAWN_NAME.test(String(object.properties.find((entry) => entry.key === 'waypointName')?.value.value ?? '')))
    ? [{ severity: 'note', message: l10n.t('No SpawnPoint_SkirmishGollum_ waypoints, so Gollum never appears in skirmish; every shipped skirmish map holds 2 to 8') }]
    : [];

export interface BuildRule {
  minEdgeDistance: number;
  heightVariation: number;
}

const isBuildable = (ground: MapGround, rule: BuildRule, x: number, y: number): boolean => {
  const cell = ground.getCell(x, y);

  if (cell < 0 || ground.flags[cell] & (CLIFF | WET | BORDER) || ground.getEdgeDistance(x, y) < rule.minEdgeDistance) {
    return false;
  }
  let low = Infinity;
  let high = -Infinity;

  for (let dy = -FOOTPRINT_SIZE / 2; dy <= FOOTPRINT_SIZE / 2; dy += CELL_SIZE) {
    for (let dx = -FOOTPRINT_SIZE / 2; dx <= FOOTPRINT_SIZE / 2; dx += CELL_SIZE) {
      const height = ground.getHeight(x + dx, y + dy);

      low = Math.min(low, height);
      high = Math.max(high, height);
    }
  }
  return high - low <= rule.heightVariation;
};

export const getBuildableShare = (ground: MapGround, rule: BuildRule, x: number, y: number, radius: number): number => {
  let samples = 0;
  let buildable = 0;

  for (let dy = -radius; dy <= radius; dy += CELL_SIZE) {
    for (let dx = -radius; dx <= radius; dx += CELL_SIZE) {
      if (dx * dx + dy * dy > radius * radius) {
        continue;
      }
      samples++;
      if (isBuildable(ground, rule, x + dx, y + dy)) {
        buildable++;
      }
    }
  }
  return samples ? buildable / samples : 0;
};

interface CastleDisc {
  radius: number;
  label: string;
}

const checkCastles = (starts: readonly Start[], ground: MapGround, rule: BuildRule, castle: CastleDisc): MapFinding[] =>
  starts.map((start): MapFinding => {
    const share = getBuildableShare(ground, rule, start.x, start.y, castle.radius);
    const severity: FindingSeverity = share < 0.6 ? 'error' : share < 0.9 ? 'warning' : 'note';

    return {
      severity,
      message: l10n.t('{0}: {1}% of the castle\'s ground is buildable (radius {2})', start.name, Math.round(share * 100), castle.label),
      at: [start.x, start.y],
    };
  });

const UNCLAIMED = -2;

export interface FarmSpot {
  x: number;
  y: number;
  owner: number;
}

const packFarms = (
  ground: MapGround,
  rule: BuildRule,
  farmRadius: number,
  cellSize: number,
  isBlocked: (x: number, y: number) => boolean,
  candidates: readonly (readonly [number, number, number, number])[],
): FarmSpot[] => {
  const origin = -ground.border * CELL_SIZE;
  const columns = Math.ceil((ground.columns * CELL_SIZE) / cellSize);
  const rows = Math.ceil((ground.rows * CELL_SIZE) / cellSize);
  const usable = new Uint8Array(columns * rows);
  const open = new Uint8Array(columns * rows);
  const claimedBy = new Int8Array(columns * rows).fill(UNCLAIMED);
  const claimedRank = new Float64Array(columns * rows);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const cx = origin + (c + 0.5) * cellSize;
      const cy = origin + (r + 0.5) * cellSize;
      const cell = ground.getCell(cx, cy);

      usable[r * columns + c] = cell >= 0 && !(ground.flags[cell] & (CLIFF | WET | BORDER)) && !isBlocked(cx, cy) ? 1 : 0;
    }
  }
  open.set(usable);
  const span = Math.ceil(farmRadius / cellSize);
  const offsetList: number[] = [];

  for (let r = -span; r <= span; r++) {
    for (let c = -span; c <= span; c++) {
      if ((r * cellSize) ** 2 + (c * cellSize) ** 2 <= farmRadius * farmRadius) {
        offsetList.push(c, r);
      }
    }
  }
  const offsets = Int32Array.from(offsetList);
  const missLimit = (offsets.length / 2) * (1 - FARM_SHARE);
  const spots: FarmSpot[] = [];
  let owner = 0;
  let rank = 0;
  const isOpen = (c: number, r: number) => {
    const at = r * columns + c;

    return c >= 0 && r >= 0 && c < columns && r < rows && (open[at] === 1 || (usable[at] === 1 && claimedRank[at] === rank && claimedBy[at] !== owner));
  };

  for (const [x, y, candidateOwner, candidateRank] of candidates) {
    if (isBlocked(x, y) || !isBuildable(ground, rule, x, y)) {
      continue;
    }
    const column = Math.floor((x - origin) / cellSize);
    const row = Math.floor((y - origin) / cellSize);
    let misses = 0;

    owner = candidateOwner;
    rank = candidateRank;

    for (let at = 0; at < offsets.length && misses < missLimit; at += 2) {
      if (!isOpen(column + offsets[at], row + offsets[at + 1])) {
        misses++;
      }
    }
    if (misses >= missLimit) {
      continue;
    }
    for (let at = 0; at < offsets.length; at += 2) {
      const cell = (row + offsets[at + 1]) * columns + column + offsets[at];

      if (isOpen(column + offsets[at], row + offsets[at + 1]) && open[cell] === 1) {
        open[cell] = 0;
        claimedBy[cell] = owner;
        claimedRank[cell] = rank;
      }
    }
    spots.push({ x, y, owner });
  }
  return spots;
};

export const countFarms = (
  start: Start,
  starts: readonly Start[],
  ground: MapGround,
  rule: BuildRule,
  castleRadius: number,
  farmRadius: number,
  cellSize: number,
): number => {
  const isOwnSide = (x: number, y: number) => {
    const own = (x - start.x) ** 2 + (y - start.y) ** 2;

    return starts.every((other) => other === start || (x - other.x) ** 2 + (y - other.y) ** 2 >= own);
  };
  const isInCastle = (x: number, y: number) => (x - start.x) ** 2 + (y - start.y) ** 2 < castleRadius * castleRadius;
  const reach = castleRadius + 2 * farmRadius;
  const step = cellSize * 2;
  const candidates: [number, number, number][] = [];

  for (let dy = -reach; dy <= reach; dy += step) {
    for (let dx = -reach; dx <= reach; dx += step) {
      const distance = dx * dx + dy * dy;

      if (distance <= reach * reach && isOwnSide(start.x + dx, start.y + dy)) {
        candidates.push([start.x + dx, start.y + dy, distance]);
      }
    }
  }
  candidates.sort((a, b) => a[2] - b[2]);
  return packFarms(ground, rule, farmRadius, cellSize, isInCastle, candidates.map(([x, y, distance]) => [x, y, 0, distance] as const)).length;
};

const listSymmetricSteps = (length: number, origin: number, cellSize: number): number[] => {
  const half = length / 2;
  const fraction = (((half - origin) / cellSize) % 1 + 1) % 1;
  const first = Math.abs(fraction - 0.5) < 1e-6 ? 0 : cellSize / 2;
  const steps: number[] = [];

  for (let distance = first; distance < half; distance += cellSize * 2) {
    steps.push(half - distance);
    if (distance) {
      steps.push(half + distance);
    }
  }
  return steps.sort((a, b) => a - b);
};

export const findFarmSpots = (
  starts: readonly { x: number; y: number }[],
  ground: MapGround,
  rule: BuildRule,
  castleRadius: number,
  farmRadius: number,
  cellSize: number,
): FarmSpot[] => {
  const [area] = ground.playable;

  if (!area || !(cellSize >= 1) || !(farmRadius > 0)) {
    return [];
  }
  const isInCastle = (x: number, y: number) => starts.some((start) => (x - start.x) ** 2 + (y - start.y) ** 2 < castleRadius * castleRadius);
  const findNearest = (x: number, y: number): [number, number] => {
    let owner = -1;
    let nearest = Infinity;
    let isTied = false;

    starts.forEach((start, at) => {
      const distance = (x - start.x) ** 2 + (y - start.y) ** 2;

      isTied = distance === nearest || (distance > nearest && isTied);
      if (distance < nearest) {
        nearest = distance;
        owner = at;
      }
    });
    return [isTied ? -1 : owner, nearest];
  };
  const origin = -ground.border * CELL_SIZE;
  const candidates: [number, number, number, number][] = [];

  for (const y of listSymmetricSteps(area[1], origin, cellSize)) {
    for (const x of listSymmetricSteps(area[0], origin, cellSize)) {
      const [owner, nearest] = findNearest(x, y);

      candidates.push([x, y, owner, starts.length ? Math.round(nearest) : candidates.length]);
    }
  }
  candidates.sort((a, b) => a[3] - b[3]);
  return packFarms(ground, rule, farmRadius, cellSize, isInCastle, candidates);
};

export const countFarmSpots = (spots: readonly FarmSpot[], startCount: number): number[] => {
  const counts = new Array<number>(startCount).fill(0);

  for (const spot of spots) {
    if (spot.owner >= 0 && spot.owner < startCount) {
      counts[spot.owner]++;
    }
  }
  return counts;
};

const checkFarms = (
  starts: readonly Start[],
  ground: MapGround,
  rule: BuildRule,
  castleRadius: number,
  farms: readonly FarmFact[],
  cellSize: number,
): MapFinding[] => {
  const radius = Math.max(0, ...farms.map((farm) => farm.radius).filter((each) => each > 0 && each <= 2000));

  if (!radius || !(cellSize >= 1)) {
    return [];
  }
  return starts.map((start): MapFinding => {
    const count = countFarms(start, starts, ground, rule, castleRadius, radius, cellSize);

    return {
      severity: count < FEWEST_FARMS ? 'warning' : 'note',
      message: l10n.t('{0}: ~{1} over {2}% (radius {3})', start.name, formatCount(count, l10n.t('farm'), l10n.t('farms')), FARM_SHARE * 100, radius),
      at: [start.x, start.y],
    };
  });
};

export const findStandingCell = (ground: MapGround, x: number, y: number): number => {
  const cell = ground.getCell(x, y);

  if (cell < 0 || isPassable(ground, cell)) {
    return cell;
  }
  const column = cell % ground.columns;
  const row = (cell - column) / ground.columns;

  for (let ring = 1; ring <= ESCAPE_RINGS; ring++) {
    for (let dy = -ring; dy <= ring; dy++) {
      for (let dx = -ring; dx <= ring; dx++) {
        const c = column + dx;
        const r = row + dy;

        if (
          Math.max(Math.abs(dx), Math.abs(dy)) === ring &&
          c >= 0 &&
          r >= 0 &&
          c < ground.columns &&
          r < ground.rows &&
          isPassable(ground, r * ground.columns + c)
        ) {
          return r * ground.columns + c;
        }
      }
    }
  }
  return -1;
};

export const findReachedRegions = (ground: MapGround, labels: Int32Array, points: readonly (readonly [number, number])[]): Set<number> => {
  const reached = new Set<number>();

  for (const [x, y] of points) {
    const cell = findStandingCell(ground, x, y);

    if (cell >= 0 && labels[cell]) {
      reached.add(labels[cell]);
    }
  }
  if (!reached.size) {
    const sizes = new Map<number, number>();

    labels.forEach((label) => label && sizes.set(label, (sizes.get(label) ?? 0) + 1));
    const largest = [...sizes].sort((a, b) => b[1] - a[1])[0];

    if (largest) {
      reached.add(largest[0]);
    }
  }
  return reached;
};

export const labelRegions = (ground: MapGround): Int32Array => {
  const { columns, rows } = ground;
  const labels = new Int32Array(columns * rows);
  const queue = new Int32Array(columns * rows);
  let next = 0;

  for (let seed = 0; seed < labels.length; seed++) {
    if (labels[seed] || !isPassable(ground, seed)) {
      continue;
    }
    next++;
    let head = 0;
    let tail = 0;

    labels[seed] = next;
    queue[tail++] = seed;
    while (head < tail) {
      const cell = queue[head++];
      const column = cell % columns;
      const row = (cell - column) / columns;

      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const c = column + dx;
          const r = row + dy;
          const neighbour = r * columns + c;

          if ((dx || dy) && c >= 0 && r >= 0 && c < columns && r < rows && !labels[neighbour] && isPassable(ground, neighbour)) {
            labels[neighbour] = next;
            queue[tail++] = neighbour;
          }
        }
      }
    }
  }
  return labels;
};

const checkReachability = (starts: readonly Start[], ground: MapGround): MapFinding[] => {
  if (starts.length < 2) {
    return [];
  }
  const labels = labelRegions(ground);
  const findings: MapFinding[] = [];
  const regions = starts.map((start) => {
    const cell = findStandingCell(ground, start.x, start.y);
    const region = cell < 0 ? 0 : labels[cell];

    if (!region) {
      findings.push({ severity: 'error', message: l10n.t('{0} stands on impassable ground', start.name), at: [start.x, start.y] });
    }
    return region;
  });

  starts.forEach((start, at) => {
    for (let other = at + 1; other < starts.length; other++) {
      if (regions[at] && regions[other] && regions[at] !== regions[other]) {
        findings.push({
          severity: 'error',
          message: l10n.t('{0} cannot be reached by ground from {1}', starts[other].name, start.name),
          at: [starts[other].x, starts[other].y],
        });
      }
    }
  });
  return findings;
};

const checkSize = (heights: GroundHeights | undefined): MapFinding[] => {
  if (!heights) {
    return [];
  }
  const size = l10n.t('Size {0} × {1} cells', heights.width, heights.height);

  if (heights.width > MAX_MAP_CELLS || heights.height > MAX_MAP_CELLS) {
    return [{ severity: 'error', message: l10n.t('{0}, over {1} a side', size, MAX_MAP_CELLS) }];
  }
  return [
    ...(heights.width > WORLDBUILDER_MAP_CELLS || heights.height > WORLDBUILDER_MAP_CELLS
      ? [{ severity: 'warning' as const, message: l10n.t('{0}, over the {1} a side WorldBuilder makes: the game may have trouble with it', size, WORLDBUILDER_MAP_CELLS) }]
      : []),
    ...(heights.border > WORLDBUILDER_BORDER
      ? [{ severity: 'warning' as const, message: l10n.t('Border {0} cells, over the {1} WorldBuilder makes: the game may have trouble with it', heights.border, WORLDBUILDER_BORDER) }]
      : []),
  ];
};

const checkWaypoints = (input: MapCheckInput): MapFinding[] => {
  const findings: MapFinding[] = [];
  const names = new Set<string>();
  const ids = new Map<number, CheckedObject>();

  for (const object of input.objects) {
    if (!isWaypoint(object)) {
      continue;
    }
    const name = getWaypointName(object);
    const id = getWaypointId(object);

    if (name && names.has(name.toLowerCase()) && !START_NAME.test(name)) {
      findings.push({ severity: 'warning', message: l10n.t('Waypoint name {0} is used twice; scripts find only one', name), at: [object.x, object.y] });
    }
    names.add(name.toLowerCase());
    if (id !== undefined && !ids.has(id)) {
      ids.set(id, object);
    }
  }
  for (const link of input.waypointLinks) {
    const missing = [...new Set([link.from, link.to])].filter((id) => !ids.has(id));
    const present = ids.get(link.from) ?? ids.get(link.to);

    if (missing.length) {
      findings.push({
        severity: 'warning',
        message: l10n.t('A waypoint link names waypoint {0}, which the map lacks', missing.join(' and ')),
        at: present && [present.x, present.y],
      });
    }
  }
  for (const area of input.triggerAreas) {
    if (area.points.length < 3) {
      findings.push({
        severity: 'warning',
        message: l10n.t('Area {0} has {1}; an area needs 3', area.name || l10n.t('(unnamed)'), formatCount(area.points.length, l10n.t('point'), l10n.t('points'))),
        at: area.points[0] && [area.points[0][0], area.points[0][1]],
      });
    }
  }
  return findings;
};

const checkTextures = (input: MapCheckInput): MapFinding[] => [
  ...(input.textureTileCount !== undefined && input.textureTileCount > MAX_TEXTURE_TILES
    ? [
        {
          severity: 'error' as const,
          message: l10n.t('Texture tiles: {0}, over the {1} the game loads', formatNumber(input.textureTileCount), formatNumber(MAX_TEXTURE_TILES)),
        },
      ]
    : []),
  ...input.missingTextures.map((name) => ({ severity: 'warning' as const, message: l10n.t('Texture {0} has no file in the load order', name) })),
];

const getBuildRule = (facts: MapCheckFacts | undefined): BuildRule => ({
  minEdgeDistance: facts?.minEdgeDistance ?? GAME_DATA_DEFAULTS.minEdgeDistance,
  heightVariation: facts?.heightVariation ?? GAME_DATA_DEFAULTS.heightVariation,
});

interface PlacedSite {
  template: string;
  radius: number;
  x: number;
  y: number;
}

const listCastleSites = (objects: readonly CheckedObject[], facts: MapCheckFacts | undefined): PlacedSite[] => {
  const radii = new Map(facts?.castleSites.map((site) => [site.template, site.radius]));

  return objects.flatMap((object) => {
    const radius = radii.get(object.template.toLowerCase());

    return radius ? [{ template: object.template, radius, x: object.x, y: object.y }] : [];
  });
};

const checkCastleSites = (sites: readonly PlacedSite[], ground: MapGround, rule: BuildRule): MapFinding[] =>
  sites.flatMap((site): MapFinding[] => {
    const share = getBuildableShare(ground, rule, site.x, site.y, site.radius);
    const severity: FindingSeverity = share < 0.6 ? 'error' : share < 0.9 ? 'warning' : 'note';

    return severity === 'note'
      ? []
      : [{ severity, message: l10n.t('{0}: {1}% of its castle\'s ground is buildable (radius {2})', site.template, Math.round(share * 100), site.radius), at: [site.x, site.y] }];
  });

const checkStartGround = (
  starts: readonly Start[],
  sites: readonly PlacedSite[],
  ground: MapGround,
  facts: MapCheckFacts | undefined,
): MapFinding[] => {
  const rule = getBuildRule(facts);
  const castle: CastleDisc = facts?.castle
    ? { radius: facts.castle.radius, label: `${facts.castle.radius}, ${facts.castle.template}` }
    : { radius: FALLBACK_CASTLE_RADIUS, label: l10n.t('{0}, unverified', FALLBACK_CASTLE_RADIUS) };

  return [
    ...checkCastles(starts, ground, rule, castle),
    ...checkCastleSites(sites, ground, rule),
    ...checkFarms(starts, ground, rule, castle.radius, facts?.farms ?? [], facts?.claimCellSize ?? GAME_DATA_DEFAULTS.claimCellSize),
    ...checkReachability(starts, ground),
  ];
};

export const createMapChecker = () => {
  let groundKey: [GroundHeights, readonly GroundWater[]] | undefined;
  let ground: MapGround | undefined;
  let startKey = '';
  let startFindings: MapFinding[] = [];

  const check = (input: MapCheckInput, facts: MapCheckFacts | undefined, limits: ObjectLimits): MapCheckReport => {
    if (!input.heights) {
      ground = undefined;
      groundKey = undefined;
    } else if (!groundKey || groundKey[0] !== input.heights || groundKey[1] !== input.water) {
      ground = readGround(input.heights, input.water);
      groundKey = [input.heights, input.water];
      startKey = '';
    }
    const counts = countObjects(input.objects, facts, input.scriptListCount);
    const held = applyGameDataLimits(limits, facts);
    const rule = getBuildRule(facts);
    const { starts, findings: duplicates } = listStarts(input.objects);
    const findings: MapFinding[] = [
      ...checkLimits(counts, held),
      ...checkRoadTypes(input.objects, facts),
      ...duplicates,
      ...checkStarts(starts, ground, rule.minEdgeDistance),
      ...checkPlayers(input, starts),
      ...checkGollumSpawns(input, starts),
    ];

    if (ground) {
      const sites = listCastleSites(input.objects, facts);
      const key = JSON.stringify([starts, sites, facts?.castle, facts?.farms, facts?.minEdgeDistance, facts?.heightVariation, facts?.claimCellSize]);

      if (key !== startKey) {
        startFindings = checkStartGround(starts, sites, ground, facts);
        startKey = key;
      }
      findings.push(...startFindings);
    }
    findings.push(...checkSize(input.heights), ...checkWaypoints(input), ...checkTextures(input));
    if (!facts) {
      findings.push({ severity: 'note', message: l10n.t('The INI files are not read yet: trees, shrubs, props, castle flags and farms are not counted') });
    }
    if (ground) {
      findings.push({
        severity: 'note',
        message: input.heights?.planes
          ? l10n.t('Ground read from the impassable plane and lakes: rivers and buildings are not counted yet')
          : l10n.t('Ground read from the heights and lakes: painted cliffs, rivers and buildings are not counted yet'),
      });
    }
    return { counts, limits: held, findings: findings.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]) };
  };

  return { check };
};

export const checkMap = (input: MapCheckInput, facts: MapCheckFacts | undefined, limits: ObjectLimits): MapCheckReport =>
  createMapChecker().check(input, facts, limits);
