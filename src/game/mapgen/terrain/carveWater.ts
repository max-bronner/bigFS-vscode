import { CIVILIAN_OWNER } from '../world/objectSets';
import type { PlannedObject } from '../../../formats/map/mapBuilder';
import type { WorldPoint } from '../layoutAnchors';
import { createRandom, getValueNoise, smoothstep } from '../noise';
import { layShoreWaves, measureShoreField, outlineShores } from '../waterBodies';
import { getSegmentDistance } from '../../../core/getSegmentDistance';
import { BANK_WIDTH, type LayoutGraph } from '../plan/planLayoutGraph';
import { measureChamfer, sampleField, type PlanGrid } from '../plan/planGrid';
import { CELL_SIZE } from '../../../formats/map/mapGround';
import { shapeLake, shapeOxbow } from './shapeLakes';
import type { TerracePlan } from '../plan/planTerraces';
import type { TerraceLake, TerraceWater } from '../plan/planWaterLayers';
import type { TerrainPlanSettings } from './terrainPlanSettings';
import type { CarvedFall } from './dressFalls';
import type { RiverNature } from '../plan/riverNature';
import { getBedDepth, getWallRun, measureBends, readField, type SunkWater } from './riverBeds';

export interface CarvedStandingWater {
  kind: 'river' | 'stream' | 'lake' | 'sea';
  height: number;
  points: WorldPoint[];
}

export interface CarvedRibbon {
  name: string;
  kind: 'river' | 'stream';
  isFord: boolean;
  height: number;
  lines: { a: WorldPoint; b: WorldPoint }[];
}

export interface CarvedWater {
  standing: CarvedStandingWater[];
  ribbons: CarvedRibbon[];
  shores: WorldPoint[][];
  objects: PlannedObject[];
  falls: CarvedFall[];
  still?: Uint8Array;
  mainKind: 'none' | 'river' | 'lake' | 'sea';
  hasWaterGroups?: boolean;
}

export const WATER_BELOW_BANK = 4;

export const getRiverSurface = (levels: readonly number[], { sunk }: Pick<TerraceWater, 'sunk'>, level: number): number => levels[level] - WATER_BELOW_BANK - (sunk?.[level] ?? 0);

const RIVER_DEPTH = 10;

const STREAM_DEPTH = 3.5;

export const FORD_DEPTH = 2.5;

const EDGE_DEPTH = 1.5;

const BED_SHARE = 0.85;

const FORD_FADE = 60;

export const SEA_FORD_DEPTH = 4.5;

const SEA_RIVER_DEPTH = 11;
const SEA_RIVER_SLOPE = 0.8;
const SEA_FORD_FADE = 220;

const BODY_MARGIN = 10;

const LAKE_DEPTH = 10;
const LAKE_SHELF = 0.3;

const LAKE_REACH = 1.22;

const LAKE_BODY_MARGIN = 2;

const SEA_DEPTH = 18;
const BEACH_WIDTH = 90;

const LAND_ABOVE_SEA = 1.5;

const SOUND_STEP = 800;

const MARSH_POOLS_PER_SOUND = 6;

const WAVES_PER_SOUND = 2;

const DRESSING = {
  riverSound: 'Amb_WaterRiver1Loop',
  lakeSound: 'Amb_WaterLakeLight1',
  seaSound: 'Amb_OceanWaves1',
} as const;

export const placeSeaSounds = (shores: readonly (readonly WorldPoint[])[], objects: PlannedObject[]): void =>
  shores.forEach(([[ax, ay], [bx, by]], index) => {
    if (index % WAVES_PER_SOUND === 0) {
      objects.push({ template: DRESSING.seaSound, x: Math.round((ax + bx) / 2), y: Math.round((ay + by) / 2), angle: 0, owner: CIVILIAN_OWNER });
    }
  });

interface StationWater {
  surface: number;
  depth: number;
  ford: number;
  top: number;
  fordDepth: number;
  bend: number;
  isRiver: boolean;
  isAtSea: boolean;
}

export interface CarveOptions {
  fordDepth?: number;
  streamDepth?: number;
  nature?: RiverNature;
  sunk?: SunkWater;
  seaLayer?: number;
}

export const carveWater = (
  graph: LayoutGraph,
  settings: TerrainPlanSettings,
  grid: PlanGrid,
  terraces: TerracePlan,
  barriers: Uint8Array,
  heights: Float32Array,
  options: CarveOptions = {},
): CarvedWater => {
  const { water, layerHeights } = terraces;
  const seed = settings.seed | 0;
  const random = createRandom(settings.seed, 0x5a7e);
  const count = grid.width * grid.height;
  const best = new Float32Array(count).fill(Infinity);
  const target = new Float32Array(count);
  const objects: PlannedObject[] = [];
  const standing: CarvedStandingWater[] = [];
  const ribbons: CarvedRibbon[] = [];
  const falls: CarvedFall[] = [];
  const place = (template: string, [x, y]: WorldPoint, angle = random.next() * Math.PI * 2, scale?: number, z?: number) =>
    objects.push({ template, x: Math.round(x), y: Math.round(y), angle, owner: CIVILIAN_OWNER, scale, ...(z === undefined ? {} : { z: Math.round(z * 10) / 10 }) });
  const stamp = (low: WorldPoint, high: WorldPoint, measure: (point: WorldPoint) => [number, number] | undefined) => {
    const [c0, r0] = grid.toSample(...low);
    const [c1, r1] = grid.toSample(...high);

    for (let row = Math.max(0, Math.floor(r0)); row <= Math.min(grid.height - 1, Math.ceil(r1)); row++) {
      for (let column = Math.max(0, Math.floor(c0)); column <= Math.min(grid.width - 1, Math.ceil(c1)); column++) {
        const at = row * grid.width + column;
        const measured = measure(grid.toWorld(column, row));

        if (measured && measured[0] < best[at]) {
          best[at] = measured[0];
          target[at] = measured[1];
        }
      }
    }
  };

  const getChannelHeight = (point: WorldPoint, across: number, halfWidth: number, station: StationWater): number => {
    const distance = Math.abs(across);
    const edge = station.surface - EDGE_DEPTH;

    if (distance <= halfWidth && station.isAtSea && station.isRiver) {
      const deep = SEA_RIVER_DEPTH + (station.fordDepth - SEA_RIVER_DEPTH) * station.ford;

      return station.surface - EDGE_DEPTH - (deep - EDGE_DEPTH) * smoothstep(0, SEA_RIVER_SLOPE * halfWidth, halfWidth - distance);
    }
    if (distance <= halfWidth && options.nature && station.isRiver) {
      return station.surface - getBedDepth(point, { ...station, nature: options.nature, across, halfWidth, edge: EDGE_DEPTH, seed });
    }
    const bed = station.surface - (station.depth + (station.fordDepth - station.depth) * station.ford);

    if (distance <= halfWidth * BED_SHARE) {
      return bed;
    }
    if (distance <= halfWidth) {
      return bed + (edge - bed) * smoothstep(halfWidth * BED_SHARE, halfWidth, distance);
    }
    const depth = station.top - WATER_BELOW_BANK - station.surface;
    const dale = options.sunk && depth > 0 ? depth * readField(grid, options.sunk.dales, point) : 0;
    const run = depth > 0 ? getWallRun(point, depth - dale, BANK_WIDTH, seed) : BANK_WIDTH;

    return edge + (station.top - dale - edge) * smoothstep(halfWidth, halfWidth + run, distance);
  };

  const courseWater = water.courses.map((course, index) => {
    const bends = measureBends(course);

    return course.stations.map((station, at): StationWater => {
      const top = layerHeights[water.layers[index][at]];
      const fordShare = Math.max(
        0,
        ...water.fords.map((ford) => {
          const away = ford.course === index ? Math.abs(station.along - course.stations[ford.station].along) : Math.hypot(station.point[0] - ford.point[0], station.point[1] - ford.point[1]);

          return 1 - smoothstep(ford.halfLength, ford.halfLength + (water.layers[index][at] === options.seaLayer ? SEA_FORD_FADE : FORD_FADE), away);
        }),
      );

      return {
        surface: top - WATER_BELOW_BANK - (options.sunk?.levels[water.layers[index][at]] ?? 0),
        depth: course.kind === 'stream' ? (options.streamDepth ?? STREAM_DEPTH) : RIVER_DEPTH + (getValueNoise(station.along, index * 977, 220, seed ^ 0x6b3) - 0.5) * 4,
        ford: course.kind === 'stream' ? 0 : fordShare,
        top,
        fordDepth: water.layers[index][at] === options.seaLayer ? SEA_FORD_DEPTH : (options.fordDepth ?? FORD_DEPTH),
        bend: bends[at],
        isRiver: course.kind === 'river',
        isAtSea: water.layers[index][at] === options.seaLayer,
      };
    });
  });

  water.courses.forEach((course, index) => {
    for (let at = 1; at < course.stations.length; at++) {
      const a = course.stations[at - 1];
      const b = course.stations[at];
      const outer = Math.max(a.halfWidth, b.halfWidth) + BANK_WIDTH;
      const length = Math.hypot(b.point[0] - a.point[0], b.point[1] - a.point[1]) || 1;

      stamp(
        [Math.min(a.point[0], b.point[0]) - outer, Math.min(a.point[1], b.point[1]) - outer],
        [Math.max(a.point[0], b.point[0]) + outer, Math.max(a.point[1], b.point[1]) + outer],
        (point) => {
          const distance = getSegmentDistance(point, a.point, b.point);
          const share = Math.min(1, Math.max(0, ((point[0] - a.point[0]) * (b.point[0] - a.point[0]) + (point[1] - a.point[1]) * (b.point[1] - a.point[1])) / length ** 2));
          const halfWidth = a.halfWidth + (b.halfWidth - a.halfWidth) * share;

          if (distance > halfWidth + BANK_WIDTH) {
            return undefined;
          }
          const near = courseWater[index][share < 0.5 ? at - 1 : at];
          const blend: StationWater = {
            ...near,
            depth: courseWater[index][at - 1].depth + (courseWater[index][at].depth - courseWater[index][at - 1].depth) * share,
            ford: courseWater[index][at - 1].ford + (courseWater[index][at].ford - courseWater[index][at - 1].ford) * share,
            bend: courseWater[index][at - 1].bend + (courseWater[index][at].bend - courseWater[index][at - 1].bend) * share,
          };
          const side = Math.sign((b.point[0] - a.point[0]) * (point[1] - a.point[1]) - (b.point[1] - a.point[1]) * (point[0] - a.point[0]));

          return [distance - halfWidth, getChannelHeight(point, side * distance, halfWidth, blend)];
        },
      );
    }
  });

  const lakes: TerraceLake[] = water.lakes;
  const lakeWaters = lakes.map((lake) =>
    lake.opensTo !== undefined
      ? shapeOxbow({ centre: lake.centre, radius: lake.radius, margin: BANK_WIDTH + 3 * CELL_SIZE, seed }, lake.opensTo, grid)
      : shapeLake({ centre: lake.centre, radius: lake.radius, top: layerHeights[lake.layer], reach: lake.radius * LAKE_REACH, margin: BANK_WIDTH + 3 * CELL_SIZE, seed }, grid, heights),
  );

  const still = new Uint8Array(count);

  lakes.forEach((lake, index) => {
    const top = layerHeights[lake.layer];
    const surface = top - WATER_BELOW_BANK - (options.sunk?.lakes[index] ?? 0);
    const { column, row, width, height, wet } = lakeWaters[index];
    const toShore = measureChamfer(wet, width, height, 0);
    const toWater = measureChamfer(wet, width, height, 1);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const local = y * width + x;
        const at = (row + y) * grid.width + column + x;
        const inside = wet[local] ? (toShore[local] - 0.5) * CELL_SIZE : -(toWater[local] - 0.5) * CELL_SIZE;

        still[at] |= wet[local];

        if (-inside > BANK_WIDTH || -inside >= best[at]) {
          continue;
        }
        best[at] = -inside;
        target[at] =
          inside >= 0
            ? surface - Math.min(lake.depth ?? LAKE_DEPTH, EDGE_DEPTH + inside * LAKE_SHELF)
            : surface - EDGE_DEPTH + (top - (options.sunk ? options.sunk.lakes[index] * options.sunk.dales[at] : 0) - surface + EDGE_DEPTH) * smoothstep(0, BANK_WIDTH, -inside);
      }
    }
  });
  for (let at = 0; at < count; at++) {
    if (Number.isFinite(best[at])) {
      heights[at] = target[at];
    }
  }

  const shores: WorldPoint[][] = [];
  const coast = settings.water === 'coast' ? graph.anchors.coast : undefined;

  if (coast) {
    const surface = layerHeights[0] - WATER_BELOW_BANK;
    const shoreNoise = sampleField(grid, graph.anchors, { scale: 600, seed: seed ^ 0x2c0a, octaves: 3 });
    const band = graph.anchors.coastReach;
    const wet = new Uint8Array(count);

    for (let row = 0; row < grid.height; row++) {
      for (let column = 0; column < grid.width; column++) {
        const at = row * grid.width + column;
        const [x, y] = grid.toWorld(column, row);
        const fromEdge = graph.anchors.getCoastDistance(x, y);
        const shore = band * (0.6 + 0.4 * shoreNoise[at]);

        if (fromEdge < shore) {
          heights[at] = surface - Math.min(SEA_DEPTH, EDGE_DEPTH + (shore - fromEdge) * 0.08);
          wet[at] = 1;
        } else if (fromEdge < shore + BEACH_WIDTH) {
          heights[at] = Math.min(heights[at], surface - EDGE_DEPTH + (heights[at] - surface + EDGE_DEPTH) * smoothstep(shore, shore + BEACH_WIDTH, fromEdge));
        } else if (!Number.isFinite(best[at])) {
          heights[at] = Math.max(heights[at], surface + LAND_ABOVE_SEA);
        }
      }
    }
    for (const points of outlineShores(measureShoreField(wet, grid.width, grid.height), grid)) {
      standing.push({ kind: 'sea', height: surface, points });
    }
    const land = Uint8Array.from(wet, (value) => 1 - value);

    for (const points of outlineShores(measureShoreField(land, grid.width, grid.height), grid)) {
      shores.push(...layShoreWaves(points, graph.anchors.size));
    }
    placeSeaSounds(shores, objects);
  }

  let riverNumber = 0;
  let fordNumber = 0;
  let streamNumber = 0;

  water.courses.forEach((course, index) => {
    const runs: number[][] = [];

    course.stations.forEach((_, at) => {
      if (!at || water.layers[index][at] !== water.layers[index][at - 1]) {
        runs.push([]);
      }
      runs[runs.length - 1].push(at);
    });
    for (const run of runs) {
      const steps = (run[0] > 0 ? 1 : 0) + (run[run.length - 1] < course.stations.length - 1 ? 1 : 0);

      if (run.length + steps < 2) {
        continue;
      }
      const surface = courseWater[index][run[0]].surface;
      const side = (at: number, sign: number, margin: number): WorldPoint => {
        const { point, normal, halfWidth } = course.stations[at];

        return [Math.round((point[0] + normal[0] * sign * (halfWidth + margin)) * 10) / 10, Math.round((point[1] + normal[1] * sign * (halfWidth + margin)) * 10) / 10];
      };
      const stepSide = (at: number, toward: number, sign: number, margin: number): WorldPoint => {
        const { point, normal, halfWidth } = course.stations[at];
        const other = course.stations[toward].point;
        const reach = sign * (halfWidth + margin);

        return [Math.round(((point[0] + other[0]) / 2 + normal[0] * reach) * 10) / 10, Math.round(((point[1] + other[1]) / 2 + normal[1] * reach) * 10) / 10];
      };
      const first = run[0];
      const last = run[run.length - 1];
      const before = first > 0 ? first - 1 : undefined;
      const after = last < course.stations.length - 1 ? last + 1 : undefined;

      standing.push({
        kind: course.kind,
        height: surface - 1,
        points: [
          ...(before === undefined ? [] : [stepSide(first, before, 1, BODY_MARGIN)]),
          ...run.map((at) => side(at, 1, BODY_MARGIN)),
          ...(after === undefined ? [] : [stepSide(last, after, 1, BODY_MARGIN), stepSide(last, after, -1, BODY_MARGIN)]),
          ...[...run].reverse().map((at) => side(at, -1, BODY_MARGIN)),
          ...(before === undefined ? [] : [stepSide(first, before, -1, BODY_MARGIN)]),
        ],
      });

      const sections = [
        ...(before === undefined ? [] : [{ at: first, a: stepSide(first, before, 1, 0), b: stepSide(first, before, -1, 0) }]),
        ...run.map((at) => ({ at, a: side(at, 1, 0), b: side(at, -1, 0) })),
        ...(after === undefined ? [] : [{ at: last, a: stepSide(last, after, 1, 0), b: stepSide(last, after, -1, 0) }]),
      ];
      const flow = !course.endsInLake && course.kind === 'river' && run[0] > (course.stations.length - 1) / 2 ? [...sections].reverse() : sections;
      const isFordAt = (section: (typeof sections)[number]) => courseWater[index][section.at].ford > 0.5;
      let segment = [flow[0]];
      const close = () => {
        if (segment.length < 2) {
          return;
        }
        const isFord = course.kind === 'river' && segment.filter(isFordAt).length * 2 > segment.length;
        const name = course.kind === 'stream' ? `stream${++streamNumber}` : isFord ? `ford${++fordNumber}` : `river${++riverNumber}`;

        ribbons.push({ name, kind: course.kind, isFord, height: surface, lines: segment.map(({ a, b }) => ({ a, b })) });
      };

      for (const section of flow.slice(1)) {
        segment.push(section);
        if (isFordAt(section) !== isFordAt(segment[0]) && segment.length > 2) {
          close();
          segment = [section];
        }
      }
      close();
      if (course.kind === 'river') {
        for (let at = 0; at < run.length; at += Math.max(1, Math.round(SOUND_STEP / 40))) {
          place(DRESSING.riverSound, course.stations[run[at]].point);
        }
      }
    }
    for (let at = 1; at < course.stations.length; at++) {
      const [upper, lower] = water.layers[index][at - 1] > water.layers[index][at] ? [at - 1, at] : water.layers[index][at - 1] < water.layers[index][at] ? [at, at - 1] : [-1, -1];

      if (upper >= 0) {
        falls.push({
          kind: course.kind,
          upper: course.stations[upper],
          lower: course.stations[lower],
          surfaces: { upper: courseWater[index][upper].surface, lower: courseWater[index][lower].surface },
        });
      }
    }
  });
  lakes.forEach((lake, index) => {
    const surface = layerHeights[lake.layer] - WATER_BELOW_BANK - (options.sunk?.lakes[index] ?? 0);
    const { column, row, width, height, wet } = lakeWaters[index];
    const toWater = measureChamfer(wet, width, height, 1);
    const body = Uint8Array.from(toWater, (distance) => (distance <= LAKE_BODY_MARGIN ? 1 : 0));
    const offset: WorldPoint = [(column - grid.border) * CELL_SIZE, (row - grid.border) * CELL_SIZE];

    for (const points of outlineShores(measureShoreField(body, width, height), { width, height, border: 0 })) {
      standing.push({ kind: 'lake', height: surface, points: points.map(([x, y]): WorldPoint => [Math.round((x + offset[0]) * 10) / 10, Math.round((y + offset[1]) * 10) / 10]) });
    }
    if (!lake.isMarsh || index % MARSH_POOLS_PER_SOUND === 0) {
      place(DRESSING.lakeSound, lake.centre);
    }
  });

  const mainKind = coast ? 'sea' : water.courses.some((course) => course.kind === 'river') ? 'river' : lakes.length ? 'lake' : 'none';

  return { standing, ribbons, shores, objects, falls, mainKind, still };
};
