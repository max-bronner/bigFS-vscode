export interface AnimalWander {
  wanderPercentage: number;
  maxWanderDistance: number;
  maxWanderRadius: number;
  fleeRange: number;
  fleeDistance: number;
  updateTimer: number;
}

export const DEFAULT_ANIMAL_WANDER: AnimalWander = {
  wanderPercentage: 50,
  maxWanderDistance: 10,
  maxWanderRadius: 10,
  fleeRange: 20,
  fleeDistance: 100,
  updateTimer: 10,
};

export interface CritterTemplate {
  template: string;
  wander?: AnimalWander;
  isSaltLick?: boolean;
  emitter?: { fx: string[]; reloadSeconds: number };
  radius: number;
  panicSpeed?: number;
}

export interface Random {
  below(bound: number): number;
}

export const createRandom = (seed: number): Random => {
  let state = seed >>> 0;

  return {
    below(bound) {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;

      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      const whole = Math.floor(bound);

      return whole < 1 ? 0 : Math.floor(value * whole);
    },
  };
};

export interface GroundPoint {
  x: number;
  y: number;
}

export const getOctagonalLength = (dx: number, dy: number, dz: number): number => {
  const [x, y, z] = [Math.abs(dx), Math.abs(dy), Math.abs(dz)];
  const ground = Math.max(x, y) + Math.min(x, y) / 4;

  return Math.max(ground, z) + Math.min(ground, z) / 4;
};

export type WanderChoice =
  | { kind: 'stay' }
  | { kind: 'home' | 'step' | 'lick'; goal: GroundPoint };

export interface IdleAnimal {
  x: number;
  y: number;
  z: number;
  angle: number;
  origin: { x: number; y: number; z: number };
}

const TURN_DRAWS = 31;

export const chooseWander = (
  animal: IdleAnimal,
  wander: AnimalWander,
  random: Random,
  isPassable: (x: number, y: number) => boolean,
  saltLick?: GroundPoint,
): WanderChoice => {
  const percent = Math.floor(Math.min(Math.max(wander.wanderPercentage, 0), 100));

  if (random.below(101) >= percent) {
    return { kind: 'stay' };
  }
  if (saltLick) {
    if (Math.hypot(saltLick.x - animal.x, saltLick.y - animal.y) > wander.maxWanderRadius) {
      return { kind: 'lick', goal: { x: saltLick.x, y: saltLick.y } };
    }
  } else if (
    getOctagonalLength(animal.origin.x - animal.x, animal.origin.y - animal.y, animal.origin.z - animal.z) > wander.maxWanderRadius
  ) {
    return { kind: 'home', goal: { x: animal.origin.x, y: animal.origin.y } };
  }

  const turn = random.below(TURN_DRAWS) - 15;
  const direction = { x: Math.cos(animal.angle) + Math.cos(turn), y: Math.sin(animal.angle) + Math.sin(turn) };
  const scale = random.below(Math.floor(Math.max(wander.maxWanderDistance, 0)) + 1);
  const goal = { x: animal.x + direction.x * scale, y: animal.y + direction.y * scale };

  return isPassable(goal.x, goal.y) ? { kind: 'step', goal } : { kind: 'stay' };
};

export const isScanFrame = (frame: number, wander: AnimalWander): boolean =>
  wander.updateTimer > 0 && frame % Math.max(1, Math.floor(wander.updateTimer)) === 0;

const FLEE_TRIES = 8;

export const findFleeGoal = (
  at: GroundPoint,
  threat: GroundPoint,
  distance: number,
  isPassable: (x: number, y: number) => boolean,
): GroundPoint | undefined => {
  const dx = at.x - threat.x;
  const dy = at.y - threat.y;
  const length = Math.hypot(dx, dy);
  const [ux, uy] = length > 0 ? [dx / length, dy / length] : [1, 0];

  for (let step = 0; step < FLEE_TRIES; step++) {
    const reach = (distance * (FLEE_TRIES - step)) / FLEE_TRIES;
    const goal = { x: at.x + ux * reach, y: at.y + uy * reach };

    if (isPassable(goal.x, goal.y)) {
      return goal;
    }
  }
  return undefined;
};

export interface PathWaypoint {
  x: number;
  y: number;
  labels: readonly string[];
  links: readonly number[];
}

export const MAX_PATH_STEPS = 512;

export const walkWaypointPath = (
  waypoints: readonly PathWaypoint[],
  label: string,
  from: GroundPoint,
  random: Random,
): GroundPoint[] => {
  const wanted = label.toLowerCase();
  let at: number | undefined;
  let nearest = Infinity;

  waypoints.forEach((waypoint, index) => {
    const distance = (waypoint.x - from.x) ** 2 + (waypoint.y - from.y) ** 2;

    if (distance < nearest && waypoint.labels.some((each) => each.toLowerCase() === wanted)) {
      nearest = distance;
      at = index;
    }
  });

  const walk: GroundPoint[] = [];
  const seen = new Set<number>();

  while (at !== undefined && walk.length < MAX_PATH_STEPS && !seen.has(at)) {
    const waypoint = waypoints[at];

    if (!waypoint) {
      break;
    }
    seen.add(at);
    walk.push({ x: waypoint.x, y: waypoint.y });
    at = waypoint.links.length > 1 ? waypoint.links[random.below(waypoint.links.length)] : waypoint.links[0];
  }
  return walk;
};

export const TEAM_OFFSET_MAX = 150;

export const getTeamOffset = (at: GroundPoint, centre: GroundPoint): GroundPoint => {
  const offset = { x: at.x - centre.x, y: at.y - centre.y };
  const length = Math.hypot(offset.x, offset.y);

  return length > TEAM_OFFSET_MAX ? { x: (offset.x * TEAM_OFFSET_MAX) / length, y: (offset.y * TEAM_OFFSET_MAX) / length } : offset;
};
