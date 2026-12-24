import type { WorldPoint } from '../layoutAnchors';
import { getFractalNoise, hashPoint } from '../noise';
import type { RegionRole } from '../archetypes/archetypeTypes';
import type { RegionGraph } from './planRegions';
import { findRegionWay } from './findRegionWay';

const REACH = 330;
const REACH_WANDER = 230;
const REACH_SCALE = 1100;
const LEAST_REACH = 230;

const HEAD_FROM_START = 850;
const HEAD_APART = 1100;
const HEAD_FROM_EDGE = 700;
const HEAD_REACH = 0.45;
const MOUTH = 680;
const HEAD = 400;
const EDGE_PER_BAY = 3200;

export interface CoastInput {
  graph: RegionGraph;
  roles: readonly (RegionRole | undefined)[];
  starts: readonly WorldPoint[];
  startRegions: readonly number[];
  size: [number, number];
  share: number;
  seed: number;
  mostEdges?: number;
  getOrbit: (region: number) => [number, number][] | undefined;
}

const measureEdges = ([x, y]: WorldPoint, [width, height]: [number, number]): number[] => [x, y, width - x, height - y];

const measureToLine = ([x, y]: WorldPoint, [ax, ay]: WorldPoint, [bx, by]: WorldPoint): [number, number] => {
  const [dx, dy] = [bx - ax, by - ay];
  const along = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / Math.max(1, dx * dx + dy * dy)));

  return [Math.hypot(x - ax - dx * along, y - ay - dy * along), along];
};

export const planCoast = ({ graph, roles, starts, startRegions, size, share, seed, mostEdges = 3, getOrbit }: CoastInput): [number, number][][] => {
  const { regions, images } = graph;
  const chance = (salt: number) => hashPoint(salt, 0xc0a5, seed) / 0x100000000;
  const total = regions.reduce((sum, region) => sum + region.samples, 0);
  const sea = new Set<number>(regions.map((_, at) => at).filter((at) => roles[at] === 'water'));
  const orbits: [number, number][][] = [];
  let covered = 0;

  const pick = (isPicked: (centre: WorldPoint) => boolean) =>
    regions.flatMap((region, at) => {
      const orbit = Math.min(...images[at]) === at || images[at].every((image) => image === at) ? getOrbit(at) : undefined;

      return orbit && orbit.every(([each]) => !roles[each] && !sea.has(each)) && orbit.some(([each]) => isPicked(regions[each].centre)) ? [orbit] : [];
    });
  const isJoined = (added: ReadonlySet<number>) =>
    startRegions.slice(1).every((start) => !!findRegionWay(regions, startRegions[0], (region) => region === start, (_, next) => (sea.has(next) || added.has(next) ? Infinity : 1)));
  const flood = (picked: readonly [number, number][][]): boolean => {
    const added = new Set(picked.flatMap((orbit) => orbit.map(([region]) => region)));
    const area = [...added].reduce((sum, region) => sum + regions[region].samples, 0);

    if (!added.size || covered + area > share * total || !isJoined(added)) {
      return false;
    }
    added.forEach((region) => sea.add(region));
    orbits.push(...picked);
    covered += area;
    return true;
  };

  const room = [0, 1, 2, 3].map((edge) => Math.min(...starts.map((start) => measureEdges(start, size)[edge])) + chance(edge) * 1200);
  const first = room.indexOf(Math.max(...room));
  const turn = chance(4) < 0.5 ? 1 : 3;
  const edges: number[] = [];
  const wanted = Math.min(mostEdges, chance(5) < 0.2 ? 1 : chance(5) < 0.65 ? 2 : 3);

  for (let next = 0; next < wanted; next++) {
    const edge = (first + (next === 2 ? 4 - turn : next * turn)) % 4;
    const flooded = flood(
      pick((centre) => {
        const wander = (getFractalNoise(...centre, REACH_SCALE, seed ^ 0xc0a5, 2) - 0.5) * 2 * REACH_WANDER;

        return measureEdges(centre, size)[edge] < Math.max(LEAST_REACH, REACH + wander);
      }),
    );

    if (flooded) {
      edges.push(edge);
    }
  }

  const fromSea = (point: WorldPoint) => Math.min(...edges.map((edge) => measureEdges(point, size)[edge]));
  const bays = Math.max(1, Math.round(edges.reduce((sum, edge) => sum + size[edge % 2 ? 0 : 1], 0) / EDGE_PER_BAY));
  const heads: WorldPoint[] = [];
  const candidates = regions
    .map((_, at) => at)
    .filter((at) => {
      const reach = edges.length ? fromSea(regions[at].centre) : 0;

      return !roles[at] && !sea.has(at) && reach > HEAD_FROM_EDGE && reach < Math.min(...size) * HEAD_REACH;
    })
    .map((at) => ({ centre: regions[at].centre, clear: Math.min(Infinity, ...starts.map(([x, y]) => Math.hypot(x - regions[at].centre[0], y - regions[at].centre[1]))), luck: chance(at + 16) }))
    .filter(({ clear }) => clear > HEAD_FROM_START)
    .sort((a, b) => Math.min(b.clear, 1500) + b.luck * 900 - Math.min(a.clear, 1500) - a.luck * 900);

  for (const { centre } of candidates) {
    if (heads.length >= bays) {
      break;
    }
    if (heads.some(([x, y]) => Math.hypot(x - centre[0], y - centre[1]) < HEAD_APART)) {
      continue;
    }
    const distances = measureEdges(centre, size);
    const edge = edges.reduce((best, each) => (distances[each] < distances[best] ? each : best));
    const slant = (chance(heads.length + 7) - 0.5) * distances[edge] * 0.9;
    const mouth: WorldPoint = edge % 2 ? [centre[0] + slant, edge === 1 ? 0 : size[1]] : [edge === 0 ? 0 : size[0], centre[1] + slant];

    if (
      flood(
        pick((point) => {
          const [distance, along] = measureToLine(point, centre, mouth);

          return distance < HEAD + (MOUTH - HEAD) * along;
        }),
      )
    ) {
      heads.push(centre);
    }
  }
  return orbits;
};
