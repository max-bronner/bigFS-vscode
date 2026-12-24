import { toBareName } from '../mapScripts/scriptUses';

interface EntryList {
  readonly entries: readonly { key: string; value: { value: boolean | number | string } }[];
}

export type TestPoint = [number, number];

export interface TestSource {
  sides: readonly EntryList['entries'][];
  teams: readonly EntryList['entries'][];
  objects: readonly { template: string; x: number; y: number; angle?: number; flags?: number; properties: EntryList['entries'] }[];
  triggerAreas: readonly { name: string; points: readonly (readonly [number, number])[] }[];
  waypointLinks: readonly { from: number; to: number }[];
}

export interface TestUnit {
  id: number;
  name: string;
  template: string;
  team: string;
  owner: string;
  x: number;
  y: number;
  angle: number;
  health: number;
  attackedBy: Set<string>;
  seenBy: Set<string>;
  isAlive: boolean;
  route: TestPoint[];
  finishedPaths: Set<string>;
  object?: number;
}

export interface TestTeam {
  key: string;
  owner: string;
  name: string;
  entries: EntryList['entries'];
  hadMember: boolean;
}

export interface TestWaypoint {
  name: string;
  x: number;
  y: number;
  id: number;
  labels: string[];
}

export interface TestWorld {
  units: TestUnit[];
  teams: Map<string, TestTeam>;
  waypoints: Map<string, TestWaypoint>;
  areas: Map<string, readonly (readonly [number, number])[]>;
  links: Map<number, number[]>;
  waypointsById: Map<number, TestWaypoint>;
  players: string[];
  relations: Map<string, { enemies: string[]; allies: string[] }>;
  everNamed: Set<string>;
  nextId: number;
}

export const UNIT_SPEED = 50;

export const MAX_UNITS = 6000;

const ROAD_FLAGS = 0x2 | 0x4;

export const readEntry = (entries: EntryList['entries'], key: string): string => String(entries.find((entry) => entry.key === key)?.value.value ?? '');

const splitTeam = (owner: string): [string, string] => {
  const slash = owner.indexOf('/');

  return slash < 0 ? ['', owner] : [owner.slice(0, slash), owner.slice(slash + 1)];
};

export const toTeamKey = (owner: string, name: string): string => `${owner}/${name}`;

export const isDefaultTeam = (team: { owner: string; name: string }): boolean => team.name.toLowerCase() === `team${team.owner}`.toLowerCase();

const addTeam = (world: TestWorld, owner: string, name: string, entries: EntryList['entries'] = []): TestTeam => {
  const key = toTeamKey(owner, name);
  let team = world.teams.get(key);

  if (!team) {
    team = { key, owner, name, entries, hadMember: false };
    world.teams.set(key, team);
  }
  return team;
};

export const addUnit = (world: TestWorld, unit: { name: string; template: string; team: TestTeam; x: number; y: number; angle?: number; object?: number }): TestUnit | undefined => {
  if (world.units.length >= MAX_UNITS) {
    return undefined;
  }

  const created: TestUnit = {
    id: world.nextId++,
    name: unit.name,
    template: unit.template,
    team: unit.team.key,
    owner: unit.team.owner,
    x: unit.x,
    y: unit.y,
    angle: unit.angle ?? 0,
    health: 100,
    attackedBy: new Set(),
    seenBy: new Set(),
    isAlive: true,
    route: [],
    finishedPaths: new Set(),
    ...(unit.object === undefined ? {} : { object: unit.object }),
  };

  unit.team.hadMember = true;
  if (created.name) {
    world.everNamed.add(created.name);
  }
  world.units.push(created);
  return created;
};

export const createTestWorld = (source: TestSource): TestWorld => {
  const players = source.sides.map((side) => readEntry(side, 'playerName'));
  const names = (text: string) => text.split(/\s+/).filter(Boolean);
  const world: TestWorld = {
    units: [],
    teams: new Map(),
    waypoints: new Map(),
    areas: new Map(source.triggerAreas.map((area) => [area.name, area.points])),
    links: new Map(),
    waypointsById: new Map(),
    players,
    relations: new Map(source.sides.map((side, at) => [players[at], { enemies: names(readEntry(side, 'playerEnemies')), allies: names(readEntry(side, 'playerAllies')) }])),
    everNamed: new Set(),
    nextId: 1,
  };

  for (const entries of source.teams) {
    const name = readEntry(entries, 'teamName');

    if (name) {
      addTeam(world, readEntry(entries, 'teamOwner'), name, entries);
    }
  }
  source.objects.forEach((object, index) => {
    const waypoint = readEntry(object.properties, 'waypointName');
    const id = object.properties.find((entry) => entry.key === 'waypointID');

    if (waypoint || id) {
      const known: TestWaypoint = {
        name: waypoint,
        x: object.x,
        y: object.y,
        id: Number(id?.value.value ?? -1),
        labels: [1, 2, 3].map((at) => readEntry(object.properties, `waypointPathLabel${at}`).toLowerCase()).filter(Boolean),
      };

      if (waypoint && !world.waypoints.has(waypoint)) {
        world.waypoints.set(waypoint, known);
      }
      if (id) {
        world.waypointsById.set(known.id, known);
      }
      return;
    }
    if ((object.flags ?? 0) & ROAD_FLAGS) {
      return;
    }

    const name = readEntry(object.properties, 'objectName');
    const owner = readEntry(object.properties, 'originalOwner');
    const [player, teamName] = splitTeam(owner);

    if (name || (owner && (player || !isDefaultTeam({ owner: player, name: teamName })))) {
      addUnit(world, { name, template: object.template, team: addTeam(world, player, teamName), x: object.x, y: object.y, angle: object.angle, object: index });
    }
  });
  for (const { from, to } of source.waypointLinks) {
    const known = world.links.get(from);

    if (known) {
      known.push(to);
    } else {
      world.links.set(from, [to]);
    }
  }
  return world;
};

export const findTeam = (world: TestWorld, raw: string, side: string): TestTeam | undefined => {
  const [owner, name] = raw.includes('/') ? splitTeam(raw) : [side, raw];
  const own = world.teams.get(toTeamKey(owner, name));

  if (own || raw.includes('/')) {
    return own;
  }

  const named = [...world.teams.values()].filter((team) => team.name === name);

  return named.length === 1 ? named[0] : undefined;
};

export const listMembers = (world: TestWorld, team: TestTeam): TestUnit[] => world.units.filter((unit) => unit.isAlive && unit.team === team.key);

export const findUnit = (world: TestWorld, raw: string): TestUnit | undefined => {
  const name = toBareName(raw);

  return world.units.find((unit) => unit.isAlive && unit.name === name);
};

export const isInPolygon = (x: number, y: number, corners: readonly (readonly [number, number])[]): boolean =>
  corners.reduce((inside, [ax, ay], at) => {
    const [bx, by] = corners[(at + 1) % corners.length];

    return ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax ? !inside : inside;
  }, false);

export const isInArea = (world: TestWorld, unit: TestUnit, area: string): boolean => {
  const corners = world.areas.get(area);

  return !!corners && isInPolygon(unit.x, unit.y, corners);
};

export const moveUnits = (units: readonly TestUnit[], x: number, y: number): void => {
  const middle = units.reduce<TestPoint>(([sx, sy], unit) => [sx + unit.x / units.length, sy + unit.y / units.length], [0, 0]);

  for (const unit of units) {
    const offsetX = unit.x - middle[0];
    const offsetY = unit.y - middle[1];
    const isNear = Math.hypot(offsetX, offsetY) <= 100;

    unit.route = [[x + (isNear ? offsetX : 0), y + (isNear ? offsetY : 0)]];
  }
};

const MAX_PATH_STEPS = 500;

export const listPathPoints = (world: TestWorld, label: string, from: TestPoint, pick: (count: number) => number): TestPoint[] => {
  const wanted = label.toLowerCase();
  let at: TestWaypoint | undefined;
  let nearest = Infinity;

  for (const waypoint of world.waypointsById.values()) {
    const distance = Math.hypot(waypoint.x - from[0], waypoint.y - from[1]);

    if (waypoint.labels.includes(wanted) && distance < nearest) {
      nearest = distance;
      at = waypoint;
    }
  }

  const walk: TestPoint[] = [];
  const seen = new Set<number>();

  while (at && walk.length < MAX_PATH_STEPS && !seen.has(at.id)) {
    seen.add(at.id);
    walk.push([at.x, at.y]);

    const links: number[] = world.links.get(at.id) ?? [];

    at = links.length ? world.waypointsById.get(links[links.length === 1 ? 0 : pick(links.length)]) : undefined;
  }
  return walk;
};

export const stepUnits = (world: TestWorld, seconds: number): void => {
  for (const unit of world.units) {
    let left = UNIT_SPEED * seconds;

    while (unit.isAlive && unit.route.length && left > 0) {
      const [x, y] = unit.route[0];
      const distance = Math.hypot(x - unit.x, y - unit.y);

      if (distance > 0) {
        unit.angle = Math.atan2(y - unit.y, x - unit.x);
      }

      if (distance <= left) {
        unit.x = x;
        unit.y = y;
        left -= distance;
        unit.route.shift();
      } else {
        unit.x += ((x - unit.x) / distance) * left;
        unit.y += ((y - unit.y) / distance) * left;
        left = 0;
      }
    }
  }
};
