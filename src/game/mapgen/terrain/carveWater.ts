import { CIVILIAN_OWNER } from '../world/objectSets';
import type { PlannedObject } from '../../../formats/map/mapBuilder';
import type { WorldPoint } from '../layoutAnchors';
import { createRandom, getValueNoise, smoothstep } from '../noise';
import { findShoreLines, measureShoreField, outlineShores } from '../waterBodies';
import { BANK_WIDTH, getSegmentDistance, type LayoutGraph } from '../plan/planLayoutGraph';
import { measureChamfer, sampleField, type PlanGrid } from '../plan/planGrid';
import { CELL_SIZE } from '../../../formats/map/mapGround';
import { shapeLake } from './shapeLakes';
import type { TerracePlan } from '../plan/planTerraces';
import type { TerraceLake } from '../plan/planWaterLayers';
import type { TerrainPlanSettings } from './terrainPlanSettings';
import type { CarvedFall } from './dressFalls';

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
  mainKind: 'none' | 'river' | 'lake' | 'sea';
  hasWaterGroups?: boolean;
}

export const WATER_BELOW_BANK = 4;

const RIVER_DEPTH = 10;

const STREAM_DEPTH = 3.5;

export const FORD_DEPTH = 2.5;

const EDGE_DEPTH = 1.5;

const BED_SHARE = 0.85;

const FORD_FADE = 60;

const BODY_MARGIN = 10;

const LAKE_DEPTH = 10;
const LAKE_SHELF = 0.3;

const LAKE_REACH = 1.22;

const LAKE_BODY_MARGIN = 2;

const SEA_DEPTH = 18;
const BEACH_WIDTH = 90;

const LAND_ABOVE_SEA = 1.5;

const SOUND_STEP = 800;

const SHORE_SOUND_POINTS = 15;

const DRESSING = {
  riverSound: 'Amb_WaterRiver1Loop',
  lakeSound: 'Amb_WaterLakeLight1',
  seaSound: 'Amb_OceanWaves1',
} as const;

interface StationWater {
  surface: number;
  depth: number;
  ford: number;
  top: number;
  fordDepth: number;
}

const getChannelHeight = (distance: number, halfWidth: number, water: StationWater): number => {
  const bed = water.surface - (water.depth + (water.fordDepth - water.depth) * water.ford);
  const edge = water.surface - EDGE_DEPTH;

  if (distance <= halfWidth * BED_SHARE) {
    return bed;
  }
  if (distance <= halfWidth) {
    return bed + (edge - bed) * smoothstep(halfWidth * BED_SHARE, halfWidth, distance);
  }
  return edge + (water.top - edge) * smoothstep(halfWidth, halfWidth + BANK_WIDTH, distance);
};

export interface CarveOptions {
  fordDepth?: number;
  streamDepth?: number;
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

  const courseWater = water.courses.map((course, index) =>
    course.stations.map((station, at): StationWater => {
      const top = layerHeights[water.layers[index][at]];
      const fordShare = Math.max(
        0,
        ...water.fords
          .filter((ford) => ford.course === index)
          .map((ford) => 1 - smoothstep(ford.halfLength, ford.halfLength + FORD_FADE, Math.abs(station.along - course.stations[ford.station].along))),
      );

      return {
        surface: top - WATER_BELOW_BANK,
        depth: course.kind === 'stream' ? (options.streamDepth ?? STREAM_DEPTH) : RIVER_DEPTH + (getValueNoise(station.along, index * 977, 220, seed ^ 0x6b3) - 0.5) * 4,
        ford: course.kind === 'stream' ? 0 : fordShare,
        top,
        fordDepth: options.fordDepth ?? FORD_DEPTH,
      };
    }),
  );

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
          };

          return [distance - halfWidth, getChannelHeight(distance, halfWidth, blend)];
        },
      );
    }
  });

  const lakes: TerraceLake[] = water.lakes;
  const lakeWaters = lakes.map((lake) =>
    shapeLake({ centre: lake.centre, radius: lake.radius, top: layerHeights[lake.layer], reach: lake.radius * LAKE_REACH, margin: BANK_WIDTH + 3 * CELL_SIZE, seed }, grid, heights),
  );

  lakes.forEach((lake, index) => {
    const top = layerHeights[lake.layer];
    const surface = top - WATER_BELOW_BANK;
    const { column, row, width, height, wet } = lakeWaters[index];
    const toShore = measureChamfer(wet, width, height, 0);
    const toWater = measureChamfer(wet, width, height, 1);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const local = y * width + x;
        const at = (row + y) * grid.width + column + x;
        const inside = wet[local] ? (toShore[local] - 0.5) * CELL_SIZE : -(toWater[local] - 0.5) * CELL_SIZE;

        if (-inside > BANK_WIDTH || -inside >= best[at]) {
          continue;
        }
        best[at] = -inside;
        target[at] =
          inside >= 0
            ? surface - Math.min(LAKE_DEPTH, EDGE_DEPTH + inside * LAKE_SHELF)
            : surface - EDGE_DEPTH + (top - surface + EDGE_DEPTH) * smoothstep(0, BANK_WIDTH, -inside);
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
      shores.push(...findShoreLines([...points].reverse(), graph.anchors.size));
    }
    for (const line of shores) {
      for (let at = Math.floor(line.length / 2) % SHORE_SOUND_POINTS; at < line.length; at += SHORE_SOUND_POINTS) {
        place(DRESSING.seaSound, line[at]);
      }
    }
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
    const surface = layerHeights[lake.layer] - WATER_BELOW_BANK;
    const { column, row, width, height, wet } = lakeWaters[index];
    const toWater = measureChamfer(wet, width, height, 1);
    const body = Uint8Array.from(toWater, (distance) => (distance <= LAKE_BODY_MARGIN ? 1 : 0));
    const offset: WorldPoint = [(column - grid.border) * CELL_SIZE, (row - grid.border) * CELL_SIZE];

    for (const points of outlineShores(measureShoreField(body, width, height), { width, height, border: 0 })) {
      standing.push({ kind: 'lake', height: surface, points: points.map(([x, y]): WorldPoint => [Math.round((x + offset[0]) * 10) / 10, Math.round((y + offset[1]) * 10) / 10]) });
    }
    place(DRESSING.lakeSound, lake.centre);
  });

  const mainKind = coast ? 'sea' : water.courses.some((course) => course.kind === 'river') ? 'river' : lakes.length ? 'lake' : 'none';

  return { standing, ribbons, shores, objects, falls, mainKind };
};
