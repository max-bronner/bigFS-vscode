import type { Vec3 } from './terrainLighting';

export const SHADOW_MAP_SIZE = 2048;
export const SHADOW_CASCADES = 3;
export const SHADOW_CASCADE_SPLIT = 0.75;
export const SHADOW_REACH_PER_ZOOM = 10;
export const SHADOW_DEPTH = 1000;
export const SHADOW_BIAS = 5;
export const SHADOW_LIGHTNESS = 0.55;
export const TERRAIN_SHADOW_LIGHTNESS = 0;
export const SHADOW_CASCADE_BLEND = 0.1;

export interface ShadowCamera {
  eye: Vec3;
  target: Vec3;
  up: Vec3;
  fovY: number;
  near: number;
  far: number;
}

export type WorldBox = [Vec3, Vec3];

export interface FittedShadow {
  viewProjection: Float32Array;
  centre: Vec3;
  radius: number;
  range: number;
  texel: number;
  viewExtent: number;
  viewStart: number;
}

const subtract = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const normalize = (a: Vec3): Vec3 => {
  const size = length(a);

  return size > 0 ? [a[0] / size, a[1] / size, a[2] / size] : [0, 0, 0];
};
const along = (origin: Vec3, direction: Vec3, distance: number): Vec3 => [
  origin[0] + direction[0] * distance,
  origin[1] + direction[1] * distance,
  origin[2] + direction[2] * distance,
];

export const getFrustumCorners = (camera: ShadowCamera, aspect: number, near: number, far: number): Vec3[] => {
  const forward = normalize(subtract(camera.target, camera.eye));
  let right = normalize(cross(forward, camera.up));

  if (!dot(right, right)) {
    right = normalize(cross(forward, Math.abs(forward[2]) > 0.9 ? [0, 1, 0] : [0, 0, 1]));
  }

  const up = cross(right, forward);
  const tanHalf = Math.tan(Math.min(Math.max(camera.fovY * 0.5, 1e-3), Math.PI / 2 - 1e-3));
  const quad = (distance: number) => {
    const halfHeight = distance * tanHalf;
    const halfWidth = halfHeight * (aspect > 0 && Number.isFinite(aspect) ? aspect : 1);
    const centre = along(camera.eye, forward, distance);

    return [
      [-halfWidth, -halfHeight],
      [halfWidth, -halfHeight],
      [-halfWidth, halfHeight],
      [halfWidth, halfHeight],
    ].map(([sx, sy]) => along(along(centre, right, sx), up, sy));
  };

  return [...quad(near), ...quad(Math.max(far, near))];
};

const FACES = [
  [0, 1, 3, 2],
  [4, 5, 7, 6],
  [0, 2, 6, 4],
  [1, 3, 7, 5],
  [0, 1, 5, 4],
  [2, 3, 7, 6],
];

const clipFace = (polygon: Vec3[], axis: number, limit: number, keepsGreater: boolean): Vec3[] => {
  const isInside = (point: Vec3) => (keepsGreater ? point[axis] >= limit : point[axis] <= limit);
  const out: Vec3[] = [];

  polygon.forEach((current, at) => {
    const previous = polygon[(at + polygon.length - 1) % polygon.length];
    const [here, there] = [isInside(current), isInside(previous)];

    if (here !== there) {
      const span = current[axis] - previous[axis];

      if (span !== 0 && Number.isFinite(span)) {
        const t = (limit - previous[axis]) / span;

        out.push([0, 1, 2].map((each) => previous[each] + (current[each] - previous[each]) * t) as Vec3);
      }
    }
    if (here) {
      out.push(current);
    }
  });
  return out;
};

const getFacePlane = (corners: Vec3[], face: number[], interior: Vec3): [number, number, number, number] | undefined => {
  let normal: Vec3 = [0, 0, 0];

  face.forEach((index, at) => {
    const [a, b] = [corners[index], corners[face[(at + 1) % face.length]]];

    normal = [normal[0] + (a[1] - b[1]) * (a[2] + b[2]), normal[1] + (a[2] - b[2]) * (a[0] + b[0]), normal[2] + (a[0] - b[0]) * (a[1] + b[1])];
  });
  if (!(dot(normal, normal) > 1e-12)) {
    return undefined;
  }

  const d = -dot(normal, corners[face[0]]);

  return dot(normal, interior) + d >= 0 ? [...normal, d] : [-normal[0], -normal[1], -normal[2], -d];
};

export const getVisibleRegion = (corners: Vec3[], [low, high]: WorldBox): Vec3[] | undefined => {
  if (![...low, ...high].every(Number.isFinite) || low.some((value, axis) => value > high[axis])) {
    return undefined;
  }

  const points: Vec3[] = [];

  for (const face of FACES) {
    let polygon = face.map((index) => corners[index]);

    for (let axis = 0; axis < 3; axis++) {
      polygon = clipFace(polygon, axis, low[axis], true);
      polygon = clipFace(polygon, axis, high[axis], false);
    }
    points.push(...polygon.filter((point) => point.every(Number.isFinite)));
  }

  const interior = corners.reduce<Vec3>((sum, corner) => [sum[0] + corner[0] / 8, sum[1] + corner[1] / 8, sum[2] + corner[2] / 8], [0, 0, 0]);
  const planes = FACES.map((face) => getFacePlane(corners, face, interior)).filter((plane) => !!plane);

  for (let index = 0; index < 8; index++) {
    const corner: Vec3 = [index & 1 ? high[0] : low[0], index & 2 ? high[1] : low[1], index & 4 ? high[2] : low[2]];

    if (planes.every(([a, b, c, d]) => a * corner[0] + b * corner[1] + c * corner[2] + d >= 0)) {
      points.push(corner);
    }
  }
  return points.length ? points : undefined;
};

const getLightBasis = (direction: Vec3): [Vec3, Vec3] => {
  const forward = dot(direction, direction) > 1e-7 ? normalize(direction) : ([0, 0, -1] as Vec3);

  return [forward, Math.abs(forward[2]) > 0.99 ? [0, 1, 0] : [0, 0, 1]];
};

const multiply = (a: ArrayLike<number>, b: ArrayLike<number>): Float32Array => {
  const out = new Float32Array(16);

  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      out[column * 4 + row] = [0, 1, 2, 3].reduce((sum, k) => sum + a[k * 4 + row] * b[column * 4 + k], 0);
    }
  }
  return out;
};

export const getLightViewProjection = (direction: Vec3, centre: Vec3, half: number, depth: number, offset: [number, number] = [0, 0]): Float32Array => {
  const [forward, upHint] = getLightBasis(direction);
  const eye = along(centre, forward, -depth);
  const back = normalize(subtract(eye, centre));
  const right = normalize(cross(upHint, back));
  const up = cross(back, right);
  const view = [right[0], up[0], back[0], 0, right[1], up[1], back[1], 0, right[2], up[2], back[2], 0, -dot(right, eye), -dot(up, eye), -dot(back, eye), 1];
  const [left, rightEdge, bottom, top] = [offset[0] - half, offset[0] + half, offset[1] - half, offset[1] + half];
  const far = depth + half;
  const projection = [
    2 / (rightEdge - left), 0, 0, 0,
    0, 2 / (top - bottom), 0, 0,
    0, 0, -2 / far, 0,
    -(rightEdge + left) / (rightEdge - left), -(top + bottom) / (top - bottom), -1, 1,
  ];

  return multiply(projection, view);
};

export interface ShadowFit {
  distance: number;
  depth: number;
  texels: number;
  bounds?: WorldBox;
}

export const fitShadowToView = (direction: Vec3, camera: ShadowCamera, aspect: number, fit: ShadowFit): FittedShadow => {
  const near = Number.isFinite(camera.near) ? Math.max(camera.near, 0) : 0;
  const reach = Number.isFinite(fit.distance) && fit.distance > 0 ? fit.distance : Number.MAX_VALUE;
  const far = Math.max(Number.isFinite(camera.far) ? Math.min(camera.far, reach) : reach, near);
  const corners = getFrustumCorners(camera, aspect, near, far);
  const points = (fit.bounds && getVisibleRegion(corners, fit.bounds)) ?? corners;
  const centre = points.reduce<Vec3>(
    (sum, point) => [sum[0] + point[0] / points.length, sum[1] + point[1] / points.length, sum[2] + point[2] / points.length],
    [0, 0, 0],
  );
  const forward = normalize(subtract(camera.target, camera.eye));
  const distances = points.map((point) => dot(forward, subtract(point, camera.eye))).filter(Number.isFinite);
  const fitted = Math.max(points.reduce((best, point) => Math.max(best, length(subtract(point, centre))), 0), 1);
  const texels = fit.texels;
  const radius = texels >= 2 ? (fitted * texels) / (texels - 1) : fitted;
  const texel = texels >= 2 ? (2 * radius) / texels : 0;
  const [lightForward, upHint] = getLightBasis(direction);
  const back: Vec3 = [-lightForward[0], -lightForward[1], -lightForward[2]];
  const right = normalize(cross(upHint, back));
  const up = cross(back, right);
  const snap = (value: number) => (texel > 0 ? Math.round(value / texel) * texel - value : 0);
  const depth = radius + Math.max(Number.isFinite(fit.depth) ? fit.depth : 0, 0);

  return {
    viewProjection: getLightViewProjection(direction, centre, radius, depth, [snap(dot(right, centre)), snap(dot(up, centre))]),
    centre,
    radius,
    range: depth + radius,
    texel,
    viewExtent: Math.max(0, ...distances),
    viewStart: distances.length ? Math.max(Math.min(...distances), 0) : 0,
  };
};

export const getGroundStart = (camera: ShadowCamera, aspect: number): number => {
  const forward = normalize(subtract(camera.target, camera.eye));
  const right = normalize(cross(forward, camera.up));
  const up = cross(right, forward);
  const halfHeight = Math.tan(camera.fovY * 0.5);
  const halfWidth = halfHeight * aspect;
  const drop = camera.eye[2] - camera.target[2];
  let nearest = Infinity;

  for (const side of [-1, 1]) {
    const ray = [0, 1, 2].map((axis) => forward[axis] - up[axis] * halfHeight + right[axis] * halfWidth * side);

    if (ray[2] < -1e-6 && drop > 0) {
      nearest = Math.min(nearest, drop / -ray[2]);
    }
  }
  return Number.isFinite(nearest) ? nearest : 0;
};

export const getCascadeReaches = (start: number, extent: number, count: number, split = SHADOW_CASCADE_SPLIT): number[] => {
  const first = Math.max(start, 1);
  const last = Math.max(extent, first);
  const log = Math.min(Math.max(split, 0), 1);

  return Array.from({ length: count }, (_, index) => {
    if (index === count - 1) {
      return Infinity;
    }

    const fraction = (index + 1) / count;
    const even = first + (last - first) * fraction;
    const geometric = first * (last / first) ** fraction;

    return even + (geometric - even) * log;
  });
};

export interface ShadowCascade {
  viewProjection: Float32Array;
  bias: number;
  texel: number;
}

export const fitShadowCascades = (
  sun: Vec3,
  camera: ShadowCamera,
  aspect: number,
  world: WorldBox | undefined,
  count = SHADOW_CASCADES,
  texels = SHADOW_MAP_SIZE,
): ShadowCascade[] => {
  if (!(dot(sun, sun) > 1e-7) || !sun.every(Number.isFinite)) {
    return [];
  }

  const zoom = length(subtract(camera.target, camera.eye));
  const fit = (distance: number) => fitShadowToView(sun, camera, aspect, { distance, depth: SHADOW_DEPTH, texels, bounds: world });
  const whole = fit(zoom * SHADOW_REACH_PER_ZOOM);
  const start = Math.max(whole.viewStart, getGroundStart(camera, aspect), 1);
  const reaches = count < 2 ? [Infinity] : getCascadeReaches(start, Math.max(whole.viewExtent, start), count);
  const volumes = reaches.map((reach, index) => (index === count - 1 ? whole : fit(reach)));
  const widest = Math.max(whole.texel, 1e-6);

  return volumes.map((volume) => ({
    viewProjection: volume.viewProjection,
    bias: (SHADOW_BIAS * Math.min(volume.texel / widest, 1)) / Math.max(volume.range, 1e-3),
    texel: volume.texel,
  }));
};

export const getCasterCulling = (surface: { twoSided: boolean }): 'none' | 'back' => (surface.twoSided ? 'none' : 'back');
