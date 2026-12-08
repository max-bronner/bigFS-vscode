import type { WorldPoint } from '../layoutAnchors';
import type { CarvedStandingWater } from './carveWater';
import { measureChamfer, type PlanGrid } from '../plan/planGrid';
import { getLoopArea, measureShoreField, outlineShores } from '../waterBodies';
import { l10n } from '../../../core/l10n';

const MAX_BED_DEPTH = 16;

const SAME_LEVEL = 1.5;

const LEVEL_GAP = 4;

const MIN_LOOP_SAMPLES = 4;

const fillPolygon = (points: readonly WorldPoint[], grid: Pick<PlanGrid, 'width' | 'height' | 'toSample'>, mark: (at: number) => void): void => {
  const samples = points.map(([x, y]) => grid.toSample(x, y));
  const rows = samples.map(([, row]) => row);
  const top = Math.max(0, Math.floor(Math.min(...rows)));
  const bottom = Math.min(grid.height - 1, Math.ceil(Math.max(...rows)));

  for (let row = top; row <= bottom; row++) {
    const crossings: number[] = [];

    for (let at = 0, back = samples.length - 1; at < samples.length; back = at++) {
      const [ax, ay] = samples[back];
      const [bx, by] = samples[at];

      if (ay <= row !== by <= row) {
        crossings.push(ax + ((row - ay) / (by - ay)) * (bx - ax));
      }
    }
    crossings.sort((a, b) => a - b);
    for (let pair = 0; pair + 1 < crossings.length; pair += 2) {
      for (let column = Math.max(0, Math.ceil(crossings[pair])); column <= Math.min(grid.width - 1, Math.floor(crossings[pair + 1])); column++) {
        mark(row * grid.width + column);
      }
    }
  }
};

export const outlineStandingWater = (
  standing: readonly CarvedStandingWater[],
  heights: Float32Array,
  grid: Pick<PlanGrid, 'width' | 'height' | 'border' | 'toSample'>,
  sea?: Uint8Array,
): CarvedStandingWater[] => {
  const outlined = standing.filter((body) => body.kind !== 'sea');
  const kept = standing.filter((body) => body.kind === 'sea');
  const levels: { height: number; bodies: CarvedStandingWater[] }[] = [];

  for (const body of [...outlined].sort((a, b) => a.height - b.height)) {
    const level = levels.at(-1);

    if (level && body.height - level.height <= SAME_LEVEL) {
      level.bodies.push(body);
    } else {
      levels.push({ height: body.height, bodies: [body] });
    }
  }
  const owner = new Int16Array(heights.length).fill(-1);
  const isStream = new Uint8Array(heights.length);

  levels.forEach((level, index) => {
    for (const body of level.bodies) {
      fillPolygon(body.points, grid, (at) => {
        const ground = heights[at];

        if (owner[at] < 0 && !sea?.[at] && ground < level.height && ground > level.height - MAX_BED_DEPTH) {
          owner[at] = index;
          isStream[at] = body.kind === 'stream' ? 1 : 0;
        }
      });
    }
  });

  return [
    ...levels.flatMap((level, index) => {
      const below = measureChamfer(Uint8Array.from(owner, (each, at) => ((each >= 0 && each < index) || sea?.[at] ? 1 : 0)), grid.width, grid.height, 1);
      const wet = Uint8Array.from(owner, (each, at) => (each === index && below[at] > LEVEL_GAP ? 1 : 0));
      const kind = [...level.bodies].sort((a, b) => Math.abs(getLoopArea(b.points)) - Math.abs(getLoopArea(a.points)))[0].kind;

      return outlineShores(measureShoreField(wet, grid.width, grid.height), grid, MIN_LOOP_SAMPLES).map((points) => ({
        kind: holdsStream(points, grid, (at) => owner[at] === index, isStream) ? 'stream' : kind,
        height: level.height,
        points,
      }));
    }),
    ...kept,
  ];
};

const holdsStream = (
  points: readonly WorldPoint[],
  grid: Pick<PlanGrid, 'width' | 'height' | 'toSample'>,
  isLevel: (at: number) => boolean,
  isStream: Uint8Array,
): boolean => {
  let streams = 0;

  fillPolygon(points, grid, (at) => {
    streams += isLevel(at) ? isStream[at] : 0;
  });
  return streams > 0;
};

const isCrossing = (a: WorldPoint, b: WorldPoint, c: WorldPoint, d: WorldPoint): boolean => {
  const side = (p: WorldPoint, q: WorldPoint, r: WorldPoint) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));

  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
};

const isInside = ([x, y]: WorldPoint, points: readonly WorldPoint[]): boolean => {
  let inside = false;

  for (let at = 0, back = points.length - 1; at < points.length; back = at++) {
    const [ax, ay] = points[back];
    const [bx, by] = points[at];

    if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) {
      inside = !inside;
    }
  }
  return inside;
};

const listEdges = (points: readonly WorldPoint[]) => points.map((point, at) => [point, points[(at + 1) % points.length]] as const);

export const checkStandingWater = (standing: readonly CarvedStandingWater[]): string[] => {
  const failures: string[] = [];
  const edges = standing.map((body) => listEdges(body.points));

  edges.forEach((own, index) => {
    const isSelfCrossing = own.some(([a, b], first) => own.some(([c, d], second) => second > first + 1 && !(first === 0 && second === own.length - 1) && isCrossing(a, b, c, d)));

    if (isSelfCrossing) {
      failures.push(l10n.t('Standing water {0} crosses itself', index + 1));
    }
    for (let other = index + 1; other < standing.length; other++) {
      const isSeaPair = standing[index].kind === 'sea' || standing[other].kind === 'sea';
      const isOverlapping =
        own.some(([a, b]) => edges[other].some(([c, d]) => isCrossing(a, b, c, d))) ||
        (!isSeaPair && (isInside(standing[index].points[0], standing[other].points) || isInside(standing[other].points[0], standing[index].points)));

      if (isOverlapping) {
        failures.push(l10n.t('Standing water {0} overlaps standing water {1}', index + 1, other + 1));
      }
    }
  });
  return failures;
};
