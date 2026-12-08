import type { MapStandingWater, MapStandingWave, MapWaveSettings } from '../../formats/map/mapWater';
import { l10n } from '../../core/l10n';

const VELOCITY_UNIT = 4;
const WAVE_LIFT = 1.5;
const MAX_WAVES_PER_SEGMENT = 512;
const WAVE_OVERLAP = 0.75;
const MAX_WAVES_PER_AREA = 4096;
const MAX_EXTENT = 4096;
const MIN_SPACING = 2;
const MAX_MILLISECONDS = 600_000;

export const SHORE_WAVE_VERTEX_FLOATS = 8;

export interface ShoreWaveMotion {
  finalWidth: number;
  initialWidth: number;
  initialHeight: number;
  velocity: number;
  timeToReach: number;
  frontAcceleration: number;
  timeToStop: number;
  backAcceleration: number;
  timeToCompress: number;
  timeToFade: number;
  total: number;
  distance: number;
}

export interface ShoreWaveArea {
  wave: MapStandingWave;
  motion: ShoreWaveMotion;
  bodyIndex: number;
  height: number;
  vertices: Float32Array<ArrayBuffer>;
  indices: Uint16Array<ArrayBuffer>;
  count: number;
  box: [number, number, number, number, number, number];
}

export interface ShoreWaves {
  areas: ShoreWaveArea[];
  skips: string[];
}

export type WaveWater = Pick<MapStandingWater, 'points' | 'height'>;

export type GroundSampler = (x: number, y: number) => number | undefined;

type Point = [number, number];

const clamp = (value: number, low: number, high: number) => (Number.isFinite(value) ? Math.min(Math.max(value, low), high) : low);
const distanceOf = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const normalize = (v: Point): Point | undefined => {
  const length = Math.hypot(v[0], v[1]);

  return Number.isFinite(length) && length > 1e-6 ? [v[0] / length, v[1] / length] : undefined;
};

export const getShoreWaveMotion = (settings: MapWaveSettings): ShoreWaveMotion | undefined => {
  const finalWidth = clamp(settings.finalWidth, 0, MAX_EXTENT);
  const finalHeight = clamp(settings.finalHeight, 0, MAX_EXTENT);
  const distance = clamp(settings.distanceFromShore, 0, MAX_EXTENT);
  const velocity = (clamp(settings.initialVelocity, 0, MAX_EXTENT) * VELOCITY_UNIT) / 1000;

  if (!(velocity > 0 && finalHeight > 0 && distance > 0 && finalWidth > 0)) {
    return undefined;
  }

  const initialWidth = (finalWidth * clamp(settings.initialWidthFraction, 0, 400)) / 100;
  const initialHeight = (initialWidth * clamp(settings.initialHeightFraction, 0, 400)) / 100;
  const timeToReach = Math.max((distance - finalHeight) / velocity, 0);
  const frontAcceleration = -(velocity * velocity) / (2 * finalHeight);
  const timeToStop = -velocity / frontAcceleration;
  const timeToRetreat = Math.sqrt(Math.abs((2 * finalHeight) / frontAcceleration));

  return {
    finalWidth,
    initialWidth,
    initialHeight,
    velocity,
    timeToReach,
    frontAcceleration,
    timeToStop,
    backAcceleration: (2 * initialHeight) / (timeToStop * timeToStop),
    timeToCompress: clamp(settings.timeToCompress, 0, MAX_MILLISECONDS),
    timeToFade: clamp(settings.timeToFade, 1, MAX_MILLISECONDS),
    total: Math.max(timeToReach + timeToStop + timeToRetreat, 1),
    distance,
  };
};

export const getShoreWaveQuad = (
  motion: ShoreWaveMotion,
  start: Point,
  direction: Point,
  delay: number,
  milliseconds: number,
): { corners: [Point, Point, Point, Point]; alpha: number } => {
  const elapsed = (((delay + milliseconds) % motion.total) + motion.total) % motion.total;
  const side: Point = [direction[1], -direction[0]];
  const along = (p: Point, d: number): Point => [p[0] + direction[0] * d, p[1] + direction[1] * d];
  const aside = (p: Point, d: number): Point => [p[0] + side[0] * d, p[1] + side[1] * d];
  let front: Point;
  let tail: Point;
  let width: number;
  let alpha: number;

  if (elapsed < motion.timeToReach) {
    const t = elapsed / Math.max(motion.timeToReach, 1);

    width = motion.initialWidth + t * (motion.finalWidth - motion.initialWidth);
    front = aside(along(start, motion.velocity * elapsed), -0.5 * width);
    tail = along(front, -motion.initialHeight);
    alpha = t;
  } else {
    const beach = along(start, motion.velocity * motion.timeToReach);
    const onBeach = elapsed - motion.timeToReach;
    const turned = Math.max(onBeach - motion.timeToStop, 0);
    const held = motion.timeToStop + motion.timeToCompress;

    width = motion.finalWidth;
    front = aside(along(beach, motion.velocity * onBeach + 0.5 * motion.frontAcceleration * onBeach * onBeach), -0.5 * width);
    alpha = 1 - Math.min(turned / motion.timeToFade, 1);

    const rest = along(beach, -motion.initialHeight);
    const tailAt =
      onBeach > held
        ? along(rest, 0.5 * motion.backAcceleration * held * held + 0.5 * motion.frontAcceleration * (onBeach - held) ** 2)
        : along(rest, 0.5 * motion.backAcceleration * onBeach * onBeach);

    tail = aside(tailAt, -0.5 * width);
  }
  return { corners: [tail, aside(tail, width), front, aside(front, width)], alpha };
};

export const getShoreWaveUniforms = (motion: ShoreWaveMotion, seconds: number): Float32Array => {
  const milliseconds = Number.isFinite(seconds) ? (seconds * 1000) % motion.total : 0;

  return new Float32Array([
    motion.finalWidth, motion.initialWidth, motion.initialHeight, motion.velocity,
    motion.timeToReach, motion.frontAcceleration, motion.timeToStop, motion.backAcceleration,
    motion.timeToCompress, motion.timeToFade, motion.total, milliseconds < 0 ? milliseconds + motion.total : milliseconds,
  ]);
};

const getDoubleArea = (points: readonly Point[]) =>
  points.reduce((sum, a, index) => {
    const b = points[(index + 1) % points.length];

    return sum + a[0] * b[1] - b[0] * a[1];
  }, 0);

const getSegmentDistance = (a: Point, b: Point, p: Point) => {
  const edge: Point = [b[0] - a[0], b[1] - a[1]];
  const length2 = edge[0] * edge[0] + edge[1] * edge[1];
  const t = length2 > 1e-9 ? clamp(((p[0] - a[0]) * edge[0] + (p[1] - a[1]) * edge[1]) / length2, 0, 1) : 0;

  return distanceOf([a[0] + edge[0] * t, a[1] + edge[1] * t], p);
};

const findNearestEdge = (point: Point, water: readonly WaveWater[]) => {
  let best = Number.POSITIVE_INFINITY;
  let found: { edge: Point; isCounterClockwise: boolean } | undefined;

  for (const area of water) {
    if (area.points.length < 2) {
      continue;
    }

    const isCounterClockwise = getDoubleArea(area.points) >= 0;

    area.points.forEach((a, index) => {
      const b = area.points[(index + 1) % area.points.length];
      const distance = getSegmentDistance(a, b, point);

      if (distance < best) {
        best = distance;
        found = { edge: [b[0] - a[0], b[1] - a[1]], isCounterClockwise };
      }
    });
  }
  return found;
};

const isInside = (points: readonly Point[], point: Point) => {
  let inside = false;

  points.forEach((a, index) => {
    const b = points[(index + 1) % points.length];

    if (a[1] > point[1] !== b[1] > point[1] && b[1] !== a[1]) {
      const x = a[0] + ((point[1] - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);

      if (point[0] < x) {
        inside = !inside;
      }
    }
  });
  return points.length >= 3 && inside;
};

const findBody = (point: Point, water: readonly WaveWater[]): WaveWater | undefined => {
  let nearest: { distance: number; area: WaveWater } | undefined;

  for (const area of water) {
    if (isInside(area.points, point)) {
      return area;
    }
    for (let index = 0; index < area.points.length && area.points.length >= 2; index++) {
      const distance = getSegmentDistance(area.points[index], area.points[(index + 1) % area.points.length], point);

      if (Number.isFinite(distance) && (!nearest || distance < nearest.distance)) {
        nearest = { distance, area };
      }
    }
  }
  return nearest?.area;
};

const getShorewardSign = (
  point: Point,
  left: Point,
  reach: number,
  water: readonly WaveWater[],
  ground: GroundSampler | undefined,
): number => {
  let delta = 0;

  for (const step of [1, 2, 4]) {
    const plus = ground?.(point[0] + left[0] * reach * step, point[1] + left[1] * reach * step);
    const minus = ground?.(point[0] - left[0] * reach * step, point[1] - left[1] * reach * step);

    if (plus !== undefined && minus !== undefined) {
      delta += plus - minus;
    }
  }
  if (delta !== 0 && Number.isFinite(delta)) {
    return delta > 0 ? 1 : -1;
  }

  const nearest = findNearestEdge(point, water);

  if (nearest) {
    const [ex, ey] = nearest.edge;
    const inward: Point = nearest.isCounterClockwise ? [-ey, ex] : [ey, -ex];
    const dot = left[0] * inward[0] + left[1] * inward[1];

    if (dot !== 0) {
      return dot < 0 ? 1 : -1;
    }
  }
  return 1;
};

const getShoreLine = (wave: MapStandingWave, water: readonly WaveWater[]): Point[] | string => {
  if (wave.points.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))) {
    return l10n.t('a point is not finite');
  }
  if (wave.points.length === 0) {
    return l10n.t('no points');
  }
  if (wave.points.length > 1) {
    return wave.points;
  }

  const [point] = wave.points;
  const nearest = findNearestEdge(point, water);
  const axis = nearest && normalize(nearest.edge);

  if (!axis) {
    return l10n.t('one point and no water outline to take its shore from');
  }

  const half = Math.max(clamp(wave.settings.finalWidth, 0, MAX_EXTENT) / 2, MIN_SPACING);

  return [
    [point[0] - axis[0] * half, point[1] - axis[1] * half],
    [point[0] + axis[0] * half, point[1] + axis[1] * half],
  ];
};

const buildArea = (
  wave: MapStandingWave,
  water: readonly WaveWater[],
  ground: GroundSampler | undefined,
): ShoreWaveArea | string => {
  const motion = getShoreWaveMotion(wave.settings);

  if (!motion) {
    return l10n.t('its waves have no speed, size or distance');
  }

  const line = getShoreLine(wave, water);

  if (typeof line === 'string') {
    return line;
  }

  const segments = line.slice(1).map((b, index): [Point, Point] => [line[index], b]);
  const length = segments.reduce((sum, [a, b]) => sum + distanceOf(a, b), 0);

  if (!(length > MIN_SPACING) || !Number.isFinite(length)) {
    return l10n.t('its line has no length');
  }

  const middle = segments[Math.floor(segments.length / 2)];
  const body = findBody([(middle[0][0] + middle[1][0]) / 2, (middle[0][1] + middle[1][1]) / 2], water);

  if (!body) {
    return l10n.t('no standing water to lie on');
  }

  const height = body.height + WAVE_LIFT;
  const delay = clamp(wave.settings.timeOffsetSecondWave, 0, MAX_MILLISECONDS);
  const vertices: number[] = [];
  const box: ShoreWaveArea['box'] = [Infinity, Infinity, height, -Infinity, -Infinity, height];
  let count = 0;
  let isMirrored = false;
  const reach = Math.max(motion.distance, MIN_SPACING);
  const halfSpan = Math.max(motion.finalWidth, motion.initialWidth) / 2;
  const addWave = (start: Point, direction: Point, waveDelay: number, isFlipped: boolean) => {
    const [u0, u1] = isFlipped ? [1, 0] : [0, 1];

    for (const [sideCorner, frontCorner, u] of [[0, 0, u0], [1, 0, u1], [0, 1, u0], [1, 1, u1]]) {
      vertices.push(start[0], start[1], direction[0], direction[1], sideCorner, frontCorner, waveDelay, u);
    }
    for (const d of [-motion.initialHeight, motion.distance]) {
      for (const s of [-halfSpan, halfSpan]) {
        const x = start[0] + direction[0] * d + direction[1] * s;
        const y = start[1] + direction[1] * d - direction[0] * s;

        box[0] = Math.min(box[0], x);
        box[1] = Math.min(box[1], y);
        box[3] = Math.max(box[3], x);
        box[4] = Math.max(box[4], y);
      }
    }
    count++;
  };

  for (const [a, b] of segments) {
    const span = distanceOf(a, b);
    const along = normalize([b[0] - a[0], b[1] - a[1]]);

    if (!along) {
      continue;
    }

    const left: Point = [-along[1], along[0]];
    const mid: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const sign = getShorewardSign(mid, left, reach, water, ground);
    const direction: Point = [left[0] * sign, left[1] * sign];
    const spots = clamp(Math.floor(span / Math.max(motion.finalWidth * WAVE_OVERLAP, 1)), 1, MAX_WAVES_PER_SEGMENT);

    for (let spot = 0; spot < spots && count + 2 <= MAX_WAVES_PER_AREA; spot++) {
      const at = ((spot + 0.5) * span) / spots;
      const centre: Point = [a[0] + along[0] * at, a[1] + along[1] * at];
      const start: Point = [centre[0] - direction[0] * motion.distance, centre[1] - direction[1] * motion.distance];

      isMirrored = !isMirrored;
      addWave(start, direction, 0, isMirrored);
      if (delay > 0) {
        addWave(start, direction, delay, !isMirrored);
      }
    }
  }
  if (!count) {
    return l10n.t('its line has no length');
  }

  const indices = new Uint16Array(count * 6);

  for (let index = 0; index < count; index++) {
    const base = index * 4;

    indices.set([base, base + 1, base + 2, base + 1, base + 3, base + 2], index * 6);
  }
  return { wave, motion, bodyIndex: water.indexOf(body), height, vertices: new Float32Array(vertices), indices, count, box };
};

export const buildShoreWaves = (
  waves: readonly MapStandingWave[],
  water: readonly WaveWater[],
  ground?: GroundSampler,
): ShoreWaves => {
  const areas: ShoreWaveArea[] = [];
  const skips: string[] = [];

  for (const wave of waves) {
    const built = buildArea(wave, water, ground);

    if (typeof built === 'string' && wave.points.length) {
      skips.push(`${wave.name || 'wave'} ${wave.id}: ${built}`);
    } else if (typeof built !== 'string') {
      areas.push(built);
    }
  }
  return { areas, skips };
};
