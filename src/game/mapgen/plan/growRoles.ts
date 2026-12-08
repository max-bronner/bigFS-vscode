import type { LayoutAnchors, WorldPoint } from '../layoutAnchors';
import { hashPoint } from '../noise';
import type { Archetype, RegionRole, RoleRule } from '../archetypes/archetypeTypes';
import type { RegionGraph } from './planRegions';
import { l10n } from '../../../core/l10n';

export interface SectorPlace {
  player: number;
  depth: number;
  lateral: number;
  edge: number;
  centre: number;
}

export interface RolePlan {
  roles: RegionRole[];
  owners: number[];
  sectors: SectorPlace[];
  starts: WorldPoint[];
  startRegions: number[];
  shares: Record<RegionRole, number>;
  baseShares: number[];
  failures: string[];
}

export interface RoleOptions {
  takeTurns?: boolean;
}

const BASE_LEAST_AREA = 900_000;

const BASE_FAILING_AREA = 720_000;

const SAMPLE_AREA = 100;

const RAGGED_REACH = 400;

const placeInSector = ([x, y]: WorldPoint, starts: readonly WorldPoint[], size: [number, number]): SectorPlace => {
  const centre: WorldPoint = [size[0] / 2, size[1] / 2];
  const distances = starts.map(([sx, sy]) => Math.hypot(sx - x, sy - y));
  const player = distances.indexOf(Math.min(...distances));
  const own = distances[player];
  const other = Math.min(Infinity, ...distances.filter((_, at) => at !== player));
  const [sx, sy] = starts[player];
  const reach = Math.max(...[[0, 0], [size[0], 0], [0, size[1]], size].map(([cx, cy]) => Math.hypot(cx - sx, cy - sy))) * 0.75;
  const depth = Number.isFinite(other) ? Math.min(1, (2 * own) / Math.max(1, own + other)) : Math.min(1, own / Math.max(1, reach));
  const toMiddle = Math.hypot(centre[0] - sx, centre[1] - sy);
  let lateral = 0.5;

  if (own > 1 && toMiddle > 1) {
    const cos = ((x - sx) * (centre[0] - sx) + (y - sy) * (centre[1] - sy)) / (own * toMiddle);

    lateral = Math.min(1, Math.acos(Math.max(-1, Math.min(1, cos))) / (Math.PI / 2));
  }
  return {
    player,
    depth,
    lateral,
    edge: Math.min(x, y, size[0] - x, size[1] - y),
    centre: Math.hypot(x - centre[0], y - centre[1]) / (Math.min(...size) / 2),
  };
};

const measureFit = (rule: RoleRule, place: SectorPlace): { outside: number; offset: number } => {
  let outside = 0;
  let offset = 0;

  for (const [band, value, scale] of [
    [rule.depth, place.depth, 1],
    [rule.lateral, place.lateral, 1],
    [rule.edge, place.edge, 1000],
    [rule.centre, place.centre, 1],
  ] as const) {
    if (!band) {
      continue;
    }
    const [low, high] = band;

    outside += Math.max(0, low - value, value - high) / scale;
    const middle = Number.isFinite(high) ? (low + high) / 2 : low;
    const half = Number.isFinite(high) ? Math.max(1e-6, (high - low) / 2) : scale;

    offset += Math.abs(value - middle) / half;
  }
  return { outside, offset };
};

export const growRoles = (
  graph: RegionGraph,
  anchors: Pick<LayoutAnchors, 'size'>,
  archetype: Archetype,
  starts: readonly WorldPoint[],
  players: number,
  seed: number,
  options: RoleOptions = {},
): RolePlan => {
  const { regions, images } = graph;
  const count = regions.length;
  const roles: (RegionRole | undefined)[] = new Array(count).fill(undefined);
  const owners = new Array<number>(count).fill(-1);
  const sectors = regions.map((region) => placeInSector(region.centre, starts.length ? starts : [[anchors.size[0] / 2, anchors.size[1] / 2]], anchors.size));
  const total = regions.reduce((sum, region) => sum + region.samples, 0);
  const area = (region: number) => regions[region].samples;
  const failures: string[] = [];
  const nearestSeed = ([x, y]: WorldPoint) => {
    let best = 0;

    regions.forEach((region, at) => {
      if (Math.hypot(region.seed[0] - x, region.seed[1] - y) < Math.hypot(regions[best].seed[0] - x, regions[best].seed[1] - y)) {
        best = at;
      }
    });
    return best;
  };
  const startRegions = starts.map(nearestSeed);
  const imageCount = images[0]?.length ?? 1;
  const playerImages = startRegions.map((region) => Array.from({ length: imageCount }, (_, image) => startRegions.indexOf(images[region][image])));
  const leaders = startRegions.map((_, player) => !playerImages.slice(0, player).some((each) => each.includes(player)));
  const noiseOf = (region: number) => hashPoint(Math.min(...images[region]), 0x51, seed) / 0x100000000;

  const getOrbit = (region: number, player: number): [number, number][] | undefined => {
    const orbit = new Map<number, number>();

    for (let image = 0; image < imageCount; image++) {
      const target = images[region][image];
      const owner = player < 0 ? -1 : playerImages[player][image];

      if (orbit.has(target) && orbit.get(target) !== owner) {
        return undefined;
      }
      orbit.set(target, owner);
    }
    return [...orbit];
  };
  const isTouchingOther = (region: number, player: number) => regions[region].neighbours.some((next) => roles[next] === 'base' && owners[next] !== player);
  const assign = (orbit: readonly [number, number][], role: RegionRole) => {
    for (const [region, player] of orbit) {
      roles[region] = role;
      owners[region] = player;
    }
  };
  const ownArea = (player: number, role: RegionRole) => regions.reduce((sum, _, at) => sum + (roles[at] === role && owners[at] === player ? area(at) : 0), 0);
  const rules = archetype.roles.filter((rule) => !rule.players || (players >= rule.players[0] && players <= rule.players[1]));
  const baseRule = rules.find((rule) => rule.role === 'base');

  if (baseRule && starts.length) {
    const target = Math.max((baseRule.share[0] * total) / starts.length, BASE_LEAST_AREA / SAMPLE_AREA);
    const done = leaders.map((isLeader) => !isLeader);

    startRegions.forEach((region, player) => {
      if (leaders[player]) {
        const orbit = getOrbit(region, player);

        if (orbit) {
          assign(orbit, 'base');
        } else {
          failures.push(l10n.t('Player {0}\'s start region is its own image', player + 1));
        }
      }
    });
    const growOnce = (player: number): boolean => {
      if (ownArea(player, 'base') >= target) {
        return false;
      }
      let best: [number, number][] | undefined;
      let bestScore = Infinity;
      const [sx, sy] = starts[player];

      for (let region = 0; region < count; region++) {
        if (roles[region] || !regions[region].neighbours.some((next) => roles[next] === 'base' && owners[next] === player)) {
          continue;
        }
        const orbit = getOrbit(region, player);

        if (!orbit || orbit.some(([each, owner]) => roles[each] || isTouchingOther(each, owner))) {
          continue;
        }
        const { outside } = measureFit(baseRule, sectors[region]);
        const [cx, cy] = regions[region].centre;
        const score = Math.hypot(cx - sx, cy - sy) + outside * 4000 + noiseOf(region) * (1 - baseRule.clumping) * RAGGED_REACH;

        if (score < bestScore) {
          best = orbit;
          bestScore = score;
        }
      }
      if (!best) {
        return false;
      }
      assign(best, 'base');
      return true;
    };

    if (options.takeTurns === false) {
      leaders.forEach((isLeader, player) => {
        while (isLeader && growOnce(player)) {
        }
      });
    } else {
      while (done.some((isDone) => !isDone)) {
        let player = -1;

        done.forEach((isDone, each) => {
          if (!isDone && (player < 0 || ownArea(each, 'base') < ownArea(player, 'base'))) {
            player = each;
          }
        });
        done[player] = !growOnce(player);
      }
    }
    starts.forEach((_, player) => {
      if (players && ownArea(player, 'base') * SAMPLE_AREA < BASE_FAILING_AREA) {
        failures.push(l10n.t('Player {0}\'s base land holds {1} million square units, under {2}', player + 1, Math.round((ownArea(player, 'base') * SAMPLE_AREA) / 1000) / 1000, BASE_FAILING_AREA / 1e6));
      }
    });
  }

  for (const rule of rules) {
    if (rule === baseRule) {
      continue;
    }
    const share = rule.share[0] + (rule.share[1] - rule.share[0]) * (hashPoint(rules.indexOf(rule), 0x77, seed) / 0x100000000);
    const isOwned = rule.perPlayer !== undefined && starts.length > 0;
    const growCluster = (player: number, target: number, isNextToOwn: boolean): number => {
      const cluster = new Set<number>();
      let grown = 0;

      while (grown < target && (!rule.clusterRegions || cluster.size < rule.clusterRegions)) {
        let best: [number, number][] | undefined;
        let bestScore = Infinity;

        for (let region = 0; region < count; region++) {
          if (roles[region]) {
            continue;
          }
          const isAdjacent = rule.shape === 'course' && players <= archetype.players[1] && !isOwned
            ? regions[region].neighbours.some((next) => roles[next] === rule.role)
            : cluster.size
            ? regions[region].neighbours.some((next) => cluster.has(next))
            : !isNextToOwn || regions[region].neighbours.some((next) => owners[next] === player && roles[next] === 'base');

          if (!isAdjacent) {
            continue;
          }
          const fit = measureFit(rule, sectors[region]);

          if (fit.outside > 0 || (isOwned && sectors[region].player !== player)) {
            continue;
          }
          const orbit = getOrbit(region, isOwned ? player : -1);

          if (!orbit || orbit.some(([each, owner]) => roles[each] || (isOwned && isTouchingOther(each, owner)))) {
            continue;
          }
          const score = fit.offset + noiseOf(region) * (1 - rule.clumping) * 2;

          if (score < bestScore) {
            best = orbit;
            bestScore = score;
          }
        }
        if (!best) {
          break;
        }
        assign(best, rule.role);
        for (const [region, owner] of best) {
          if (owner === player) {
            cluster.add(region);
          }
          grown += isOwned ? (owner === player ? area(region) : 0) : area(region);
        }
      }
      return grown;
    };

    if (rule.shape === 'course' && players <= archetype.players[1]) {
      for (const orbit of planCourse(graph, sectors, roles, rule, getOrbit)) {
        assign(orbit, rule.role);
      }
    }
    if (isOwned) {
      const target = (share * total) / starts.length / Math.max(1, rule.perPlayer!);

      for (let round = 0; round < rule.perPlayer!; round++) {
        leaders.forEach((isLeader, player) => {
          if (isLeader) {
            growCluster(player, target, true);
          }
        });
      }
    } else {
      let grown = rule.shape === 'course' && players <= archetype.players[1] ? roles.reduce((sum, role, region) => sum + (role === rule.role ? area(region) : 0), 0) : 0;
      const target = share * total;

      while (grown < target) {
        const added = growCluster(-1, target - grown, false);

        if (!added) {
          break;
        }
        grown += added;
      }
    }
  }
  const finalRoles = roles.map((role) => role ?? 'open');

  openCutWild(graph, finalRoles, owners, startRegions);
  if (!players) {
    finalRoles.forEach((role, region) => {
      if (role === 'base' || owners[region] >= 0) {
        finalRoles[region] = role === 'base' ? 'open' : role;
        owners[region] = -1;
      }
    });
  }
  const shares = Object.fromEntries(['base', 'expansion', 'contested', 'flank', 'wild', 'water', 'highland', 'open'].map((role) => [role, 0])) as Record<RegionRole, number>;

  finalRoles.forEach((role, region) => (shares[role] += area(region) / Math.max(1, total)));
  return {
    roles: finalRoles,
    owners,
    sectors,
    starts: [...starts],
    startRegions,
    shares,
    baseShares: starts.map((_, player) => finalRoles.reduce((sum, role, region) => sum + (owners[region] === player && role === 'base' ? area(region) : 0), 0) / Math.max(1, total)),
    failures,
  };
};

const COURSE_END_EDGE = 300;

const planCourse = (
  graph: RegionGraph,
  sectors: readonly SectorPlace[],
  roles: readonly (RegionRole | undefined)[],
  rule: RoleRule,
  getOrbit: (region: number, player: number) => [number, number][] | undefined,
): [number, number][][] => {
  const { regions, images } = graph;
  const count = regions.length;
  const low = rule.depth?.[0] ?? 0.7;
  const isFree = (region: number) => !roles[region];
  const ends = regions
    .map((_, at) => at)
    .filter(
      (at) =>
        isFree(at) &&
        sectors[at].edge < COURSE_END_EDGE &&
        sectors[at].depth >= low &&
        regions[at].neighbours.every((next) => sectors[next].edge >= COURSE_END_EDGE || sectors[next].depth <= sectors[at].depth) &&
        Math.min(...images[at]) === at,
    );
  let middle = -1;

  regions.forEach((_, at) => {
    if (isFree(at) && (middle < 0 || sectors[at].centre < sectors[middle].centre)) {
      middle = at;
    }
  });
  const orbits: [number, number][][] = [];

  for (const end of ends) {
    if (middle < 0) {
      break;
    }
    const cost = new Float64Array(count).fill(Infinity);
    const previous = new Int32Array(count).fill(-1);
    const settled = new Uint8Array(count);

    cost[end] = 0;
    for (;;) {
      let current = -1;

      for (let at = 0; at < count; at++) {
        if (!settled[at] && cost[at] < Infinity && (current < 0 || cost[at] < cost[current])) {
          current = at;
        }
      }
      if (current < 0 || current === middle) {
        break;
      }
      settled[current] = 1;
      for (const next of regions[current].neighbours) {
        if (!isFree(next)) {
          continue;
        }
        const [ax, ay] = regions[current].centre;
        const [bx, by] = regions[next].centre;
        const step = Math.hypot(bx - ax, by - ay) * (1 + 6 * (1 - sectors[next].depth));

        if (cost[current] + step < cost[next]) {
          cost[next] = cost[current] + step;
          previous[next] = current;
        }
      }
    }
    if (!Number.isFinite(cost[middle])) {
      continue;
    }
    for (let at = middle; at >= 0; at = previous[at]) {
      const orbit = getOrbit(at, -1);

      if (orbit) {
        orbits.push(orbit);
      }
    }
  }
  return orbits;
};

const openCutWild = (graph: RegionGraph, roles: RegionRole[], owners: readonly number[], startRegions: readonly number[]): void => {
  const { regions, images } = graph;
  const count = regions.length;

  startRegions.forEach((from, player) => {
    const targets = regions.map((_, at) => at).filter((at) => (roles[at] === 'expansion' && owners[at] === player) || roles[at] === 'contested');

    for (const target of targets) {
      const cost = new Float64Array(count).fill(Infinity);
      const previous = new Int32Array(count).fill(-1);
      const settled = new Uint8Array(count);

      cost[from] = 0;
      for (;;) {
        let current = -1;

        for (let at = 0; at < count; at++) {
          if (!settled[at] && cost[at] < Infinity && (current < 0 || cost[at] < cost[current])) {
            current = at;
          }
        }
        if (current < 0 || current === target) {
          break;
        }
        settled[current] = 1;
        for (const next of regions[current].neighbours) {
          const [ax, ay] = regions[current].centre;
          const [bx, by] = regions[next].centre;
          const step = Math.hypot(bx - ax, by - ay) * (roles[next] === 'wild' ? 50 : 1);

          if (cost[current] + step < cost[next]) {
            cost[next] = cost[current] + step;
            previous[next] = current;
          }
        }
      }
      for (let at = target; at >= 0; at = previous[at]) {
        if (roles[at] === 'wild') {
          for (const image of images[at]) {
            roles[image] = 'open';
          }
        }
      }
    }
  });
};
