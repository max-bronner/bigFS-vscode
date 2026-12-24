import { CELL_SIZE } from '../../../formats/map/mapGround';
import type { LayoutAnchors, WorldPoint } from '../layoutAnchors';
import { createRandom, type Random } from '../noise';
import type { LakeForm } from '../archetypes/archetypeTypes';
import { smoothLine } from '../smoothLine';
import { findRegionWay } from './findRegionWay';
import type { RolePlan } from './growRoles';
import type { PlanGrid } from './planGrid';
import type { RegionGraph } from './planRegions';
import type { WaterCourse } from './planWaterCourses';
import type { TerraceLake } from './planWaterLayers';

const SHARE: [number, number] = [0.035, 0.075];

const RADII: Record<Exclude<LakeForm, 'oxbow'>, [number, number]> = { large: [230, 470], isle: [290, 480], chain: [330, 560], tarn: [135, 230], marsh: [270, 450] };

const WILD: Record<Exclude<LakeForm, 'oxbow'>, [number, number]> = { large: [0, 0.4], isle: [0, 0.3], chain: [0, 0.25], tarn: [0.12, 0.6], marsh: [0, 0.08] };

const SIZES = [1, 0.8, 0.62];

const SHORE = 1.22;

const FROM_START = 640;
const FROM_EDGE = 90;
const FROM_SEA = 260;
const FROM_RIVER = 150;

const TRIES = 260;
const MOST_HELD = 0.06;

const REGION_SHARE = 0.4;

const ISLE: [number, number] = [0.2, 0.3];

const CHAIN_RADII: [number, number] = [0.24, 0.34];
const LEAST_CHAIN = 78;
const CHAIN_STREAM = 17;

const POOL_RADII: [number, number] = [34, 82];
const POOL_DEPTH = 2.6;
const POOLS_APART = 26;
const POOL_TRIES = 90;
const MOST_POOLS = 18;

const OXBOW_RADII: [number, number] = [150, 235];
const OXBOW_GAP = 75;

export interface PlannedLake {
  centres: WorldPoint[];
  radius: number;
  regions: number[];
  pools: Omit<TerraceLake, 'layer'>[];
  streams: { points: WorldPoint[]; halfWidth: number }[];
}

export interface LakeInput {
  grid: PlanGrid;
  graph: RegionGraph;
  anchors: LayoutAnchors;
  roles: RolePlan;
  seas: readonly number[];
  courses: readonly WaterCourse[];
  others: readonly PlannedLake[];
  seed: number;
}

const getDistance = ([ax, ay]: WorldPoint, [bx, by]: WorldPoint): number => Math.hypot(bx - ax, by - ay);

const layPools = (form: Exclude<LakeForm, 'oxbow'>, [x, y]: WorldPoint, radius: number, random: Random): Pick<PlannedLake, 'pools' | 'streams'> => {
  const between = ([low, high]: readonly [number, number]) => low + (high - low) * random.next();

  if (form === 'marsh') {
    const pools: PlannedLake['pools'] = [];

    for (let attempt = 0; attempt < POOL_TRIES && pools.length < MOST_POOLS; attempt++) {
      const angle = random.next() * Math.PI * 2;
      const own = between(POOL_RADII);
      const away = Math.sqrt(random.next()) * (radius * SHORE - own * SHORE);
      const centre: WorldPoint = [x + Math.cos(angle) * away, y + Math.sin(angle) * away];

      if (pools.every((pool) => getDistance(pool.centre, centre) > (pool.radius + own) * SHORE + POOLS_APART)) {
        pools.push({ centre, radius: own, depth: POOL_DEPTH, isMarsh: true });
      }
    }
    return { pools, streams: [] };
  }
  if (form === 'chain') {
    const count = radius > 420 ? 4 : 3;
    const heading = random.next() * Math.PI;
    const pools = Array.from({ length: count }, (_, at) => {
      const along = ((at / (count - 1)) * 2 - 1) * radius * 0.86;
      const across = (random.next() - 0.5) * radius * 0.6;

      return { centre: [x + Math.cos(heading) * along - Math.sin(heading) * across, y + Math.sin(heading) * along + Math.cos(heading) * across] as WorldPoint, radius: Math.max(LEAST_CHAIN, Math.min(between(CHAIN_RADII) * radius, (radius * 0.7) / count + 40)) };
    });
    const streams = pools.slice(1).map((pool, at) => {
      const from = pools[at];
      const bow = (random.next() - 0.5) * 120;
      const length = getDistance(from.centre, pool.centre);
      const [dx, dy] = [(pool.centre[0] - from.centre[0]) / length, (pool.centre[1] - from.centre[1]) / length];
      const on = (along: number, across: number): WorldPoint => [from.centre[0] + dx * along - dy * across, from.centre[1] + dy * along + dx * across];

      return { points: smoothLine([on(from.radius * 0.3, 0), on(length * 0.4, bow), on(length * 0.65, bow * 0.6), on(length - pool.radius * 0.3, 0)], 3), halfWidth: CHAIN_STREAM };
    });

    return { pools, streams };
  }
  return { pools: [{ centre: [x, y], radius, ...(form === 'isle' ? { isle: radius * between(ISLE) } : {}), ...(form === 'tarn' ? { isTarn: true } : {}) }], streams: [] };
};

export const planLake = (input: LakeInput, form: LakeForm): PlannedLake | undefined => {
  const { grid, graph, anchors, roles, seas, courses, others, seed } = input;
  const random = createRandom(seed, 0x1a4e + others.length);
  const [width, height] = anchors.size;
  const seaRegions = new Set(seas);
  const regionAt = (x: number, y: number) => {
    const [column, row] = grid.toSample(x, y);

    return graph.labels[Math.min(grid.height - 1, Math.max(0, Math.round(row))) * grid.width + Math.min(grid.width - 1, Math.max(0, Math.round(column)))];
  };
  const readDisc = ([x, y]: WorldPoint, radius: number): number[] => {
    const read: number[] = [];

    for (let ring = 0.5; ring < 6; ring++) {
      const count = Math.round(ring * 6);

      for (let at = 0; at < count; at++) {
        const angle = (2 * Math.PI * at) / count;

        read.push(regionAt(x + (Math.cos(angle) * radius * ring) / 6, y + (Math.sin(angle) * radius * ring) / 6));
      }
    }
    return read;
  };
  const listRegions = (centres: readonly WorldPoint[], radius: number): number[] => {
    const covered = new Map<number, number>();
    const reach = Math.ceil(radius / CELL_SIZE);
    const starts = new Set(roles.startRegions);

    for (const centre of centres) {
      const [column, row] = grid.toSample(...centre).map(Math.round);

      for (let y = -reach; y <= reach; y++) {
        for (let x = -reach; x <= reach; x++) {
          if (Math.hypot(x, y) <= reach) {
            const region = graph.labels[Math.min(grid.height - 1, Math.max(0, row + y)) * grid.width + Math.min(grid.width - 1, Math.max(0, column + x))];

            covered.set(region, (covered.get(region) ?? 0) + 1);
          }
        }
      }
    }
    return [...covered].filter(([region, samples]) => !starts.has(region) && samples >= REGION_SHARE * graph.regions[region].samples).map(([region]) => region);
  };
  const isJoined = (lake: ReadonlySet<number>) =>
    roles.startRegions.slice(1).every((start) => !!findRegionWay(graph.regions, roles.startRegions[0], (region) => region === start, (_, next) => (lake.has(next) || roles.roles[next] === 'wild' || seaRegions.has(next) ? Infinity : 1)));

  const isClear = (centre: WorldPoint, shore: number, but?: WaterCourse) =>
    courses.every((course) => course === but || course.stations.every(({ point, halfWidth }) => getDistance(point, centre) > shore + halfWidth + FROM_RIVER)) &&
    others.every((lake) => lake.centres.every((other) => getDistance(other, centre) > shore + lake.radius * SHORE + FROM_SEA));

  if (form === 'oxbow') {
    return planOxbow(input, random, { readDisc, listRegions, isJoined, isClear }) ?? planLake(input, 'large');
  }
  const [least, most] = RADII[form];
  const [leastWild, mostWild] = WILD[form];
  const wanted = form === 'large' || form === 'isle' ? Math.min(most, Math.max(least, Math.sqrt((width * height * (SHARE[0] + (SHARE[1] - SHARE[0]) * random.next())) / Math.PI))) : least + (most - least) * random.next();

  for (const size of SIZES) {
    const radius = wanted * size;
    const shore = radius * SHORE;

    if (radius < least * 0.75) {
      break;
    }
    const places: { centres: WorldPoint[]; luck: number }[] = [];

    for (let attempt = 0; attempt < TRIES; attempt++) {
      const [x, y]: WorldPoint = [random.next() * width, random.next() * height];
      const luck = random.next();

      if (Math.min(x, y, width - x, height - y) < shore + FROM_EDGE || roles.starts.some(([sx, sy]) => Math.hypot(sx - x, sy - y) < shore + FROM_START)) {
        continue;
      }
      const under = readDisc([x, y], shore);
      const wild = under.filter((region) => roles.roles[region] === 'wild').length / under.length;
      const held = under.filter((region) => roles.roles[region] === 'base' || roles.roles[region] === 'expansion').length / under.length;

      if (wild < leastWild || wild > mostWild || held > MOST_HELD || readDisc([x, y], shore + FROM_SEA).some((region) => seaRegions.has(region))) {
        continue;
      }
      if (under.some((region) => roles.roles[region] === 'water') || !isClear([x, y], shore)) {
        continue;
      }
      const centres = anchors.getImages(x, y).filter(([ix, iy], at, all) => all.findIndex(([ox, oy]) => Math.hypot(ox - ix, oy - iy) < 1) === at);

      if (centres.some(([ix, iy], at) => centres.slice(0, at).some(([ox, oy]) => Math.hypot(ox - ix, oy - iy) < 2 * shore + FROM_SEA))) {
        continue;
      }
      places.push({ centres, luck: luck + Math.min(0.3, wild) * 1.6 });
    }
    for (const { centres } of places.sort((a, b) => b.luck - a.luck).slice(0, 8)) {
      const regions = listRegions(centres, radius);

      if (isJoined(new Set(regions))) {
        const { pools, streams } = layPools(form, centres[0], radius, random);

        const copy = (point: WorldPoint, image: number): WorldPoint => (image ? nearest(anchors.getImages(...point), centres[image]) : point);

        return {
          centres,
          radius,
          regions,
          pools: centres.flatMap((_, image) => pools.map((pool) => ({ ...pool, centre: copy(pool.centre, image) }))),
          streams: centres.flatMap((_, image) => streams.map((stream) => ({ ...stream, points: stream.points.map((point) => copy(point, image)) }))),
        };
      }
    }
  }
  return undefined;
};

const nearest = (points: readonly WorldPoint[], to: WorldPoint): WorldPoint => points.reduce((best, each) => (getDistance(each, to) < getDistance(best, to) ? each : best));

const planOxbow = (
  { grid, anchors, roles, seas, courses }: LakeInput,
  random: Random,
  { readDisc, listRegions, isJoined, isClear }: {
    readDisc: (centre: WorldPoint, radius: number) => number[];
    listRegions: (centres: readonly WorldPoint[], radius: number) => number[];
    isJoined: (lake: ReadonlySet<number>) => boolean;
    isClear: (centre: WorldPoint, shore: number, but?: WaterCourse) => boolean;
  },
): PlannedLake | undefined => {
  const radius = OXBOW_RADII[0] + (OXBOW_RADII[1] - OXBOW_RADII[0]) * random.next();
  const seaRegions = new Set(seas);
  const places = courses.flatMap((course) =>
    course.kind !== 'river'
      ? []
      : course.stations.flatMap(({ point, normal, halfWidth }) =>
          [-1, 1].map((side) => {
            const away = side * (halfWidth + OXBOW_GAP + radius);
            const centre: WorldPoint = [point[0] + normal[0] * away, point[1] + normal[1] * away];

            return { course, centre, opensTo: Math.atan2(-side * normal[1], -side * normal[0]), luck: random.next() };
          }),
        ),
  );

  for (const { course, centre, opensTo } of places.sort((a, b) => b.luck - a.luck)) {
    const under = grid.getEdgeDistance(...centre) > radius + FROM_EDGE && roles.starts.every((start) => getDistance(start, centre) > radius + FROM_START) ? readDisc(centre, radius) : [];

    if (
      !under.length ||
      under.some((region) => seaRegions.has(region) || roles.roles[region] === 'expansion') ||
      under.filter((region) => roles.roles[region] === 'wild' || roles.roles[region] === 'base').length > under.length * 0.15 ||
      course.stations.some((station) => getDistance(station.point, centre) < radius + station.halfWidth + OXBOW_GAP * 0.8) ||
      !isClear(centre, radius, course)
    ) {
      continue;
    }
    const centres = anchors.getImages(...centre).filter((image, at, all) => all.findIndex((other) => getDistance(other, image) < 1) === at);
    const inward: WorldPoint = [centre[0] + Math.cos(opensTo) * 50, centre[1] + Math.sin(opensTo) * 50];
    const regions = listRegions(centres, radius);

    if (centres.some((image, at) => centres.slice(0, at).some((other) => getDistance(image, other) < 2 * radius + FROM_SEA)) || !isJoined(new Set(regions))) {
      continue;
    }
    return {
      centres,
      radius,
      regions,
      pools: centres.map((image) => {
        const to = nearest(anchors.getImages(...inward), image);

        return { centre: image, radius, opensTo: Math.atan2(to[1] - image[1], to[0] - image[0]) };
      }),
      streams: [],
    };
  }
  return undefined;
};
