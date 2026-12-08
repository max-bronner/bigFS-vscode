import type { Vec3 } from './terrainLighting';

export const MIN_PITCH = 0.3;
export const MAX_PITCH = 1.3;
const PAN_SPEED_PER_DISTANCE = 0.9;
const MIN_PAN_PER_SECOND = 8;
export const DEFAULT_DISTANCE_RANGE: readonly [number, number] = [8, 4000];
const PAN_ACCELERATION = 9;
const PAN_DECELERATION = 14;
const ZOOM_RESPONSE = 12;
const ZOOM_SNAP_FRACTION = 1e-4;
const MAX_FRAME_SECONDS = 0.1;
const RADIANS_PER_PIXEL = 0.008;
const ROTATE_SENSITIVITY = 0.5;
const ZOOM_PER_LINE = 1.15;
const MIN_ZOOM_STEP_OF_MIN_DISTANCE = 1;
export const DEFAULT_PITCH = (37.5 * Math.PI) / 180;
const TACTICAL_HORIZONTAL_FOV = (50 * Math.PI) / 180;
export const EYE_CLEARANCE = 4;
const EYE_EASED_CLEARANCE = 12;
const GROUND_FOOTPRINT_OF_REACH = 0.5;
const MIN_GROUND_FOOTPRINT = 20;
const GROUND_FOOTPRINT_SAMPLES = 25;
const FOCUS_HEIGHT_RESPONSE = 9;
const FOCUS_HEIGHT_SETTLED = 1e-3;
const GROUND_INSET_SCREEN_FRACTION = 0.95;

export interface Ray {
  origin: Vec3;
  direction: Vec3;
}

export interface RtsCameraState {
  focus: Vec3;
  yaw: number;
  pitch: number;
  distance: number;
  zoomTarget: number;
  minDistance: number;
  maxDistance: number;
  fovY: number;
  panInput: [number, number];
  panVelocity: [number, number];
  panBounds: [number, number, number, number] | undefined;
  farReach: number;
  zoomAnchor: Vec3 | undefined;
  isFocusHeld: boolean;
  focusClimb: number;
  focusGround: number | undefined;
}

export type GroundHeight = (x: number, y: number) => number;

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const normalize = (v: Vec3): Vec3 => {
  const length = Math.hypot(v[0], v[1], v[2]);

  return length > 0 ? [v[0] / length, v[1] / length, v[2] / length] : [0, 0, 0];
};
const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

export const createRtsCamera = (): RtsCameraState => ({
  focus: [0, 0, 0],
  yaw: 0,
  pitch: DEFAULT_PITCH,
  distance: 200,
  zoomTarget: 200,
  minDistance: DEFAULT_DISTANCE_RANGE[0],
  maxDistance: DEFAULT_DISTANCE_RANGE[1],
  fovY: Math.PI / 4,
  panInput: [0, 0],
  panVelocity: [0, 0],
  panBounds: undefined,
  farReach: 0,
  zoomAnchor: undefined,
  isFocusHeld: false,
  focusClimb: 0,
  focusGround: undefined,
});

export const getTowardsEye = ({ yaw, pitch }: Pick<RtsCameraState, 'yaw' | 'pitch'>): Vec3 => {
  const horizontal = Math.cos(pitch);

  return [Math.sin(yaw) * horizontal, -Math.cos(yaw) * horizontal, Math.sin(pitch)];
};

export const getEye = (camera: RtsCameraState): Vec3 => {
  const back = getTowardsEye(camera);

  return [0, 1, 2].map((axis) => camera.focus[axis] + back[axis] * camera.distance) as Vec3;
};

export const getClipRange = (camera: RtsCameraState): [number, number] => {
  const near = Math.max(camera.distance * 0.005, 1e-3);

  return [near, Math.max(camera.distance * 10, near * 1000, camera.distance + camera.farReach)];
};

export const getTacticalFovY = (width: number, height: number): number | undefined =>
  width > 0 && height > 0
    ? 2 * Math.atan((Math.tan(TACTICAL_HORIZONTAL_FOV / 2) * height) / width)
    : undefined;

export const getViewProjection = (camera: RtsCameraState, aspect: number): Float32Array => {
  const eye = getEye(camera);
  const z = getTowardsEye(camera);
  const x = normalize(cross([0, 0, 1], z));
  const y = cross(z, x);
  const [near, far] = getClipRange(camera);
  const f = 1 / Math.tan(camera.fovY / 2);
  const view = [
    x[0], y[0], z[0], 0,
    x[1], y[1], z[1], 0,
    x[2], y[2], z[2], 0,
    -dot(x, eye), -dot(y, eye), -dot(z, eye), 1,
  ];
  const projection = [
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) / (near - far), -1,
    0, 0, (2 * far * near) / (near - far), 0,
  ];
  const out = new Float32Array(16);

  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      for (let k = 0; k < 4; k++) {
        out[column * 4 + row] += projection[k * 4 + row] * view[column * 4 + k];
      }
    }
  }
  return out;
};

export const getPointerRay = (camera: RtsCameraState, x: number, y: number, aspect: number): Ray => {
  const back = getTowardsEye(camera);
  const right = normalize(cross([0, 0, 1], back));
  const up = cross(back, right);
  const tangent = Math.tan(camera.fovY / 2);
  const sideways = (x * 2 - 1) * tangent * aspect;
  const upwards = (1 - y * 2) * tangent;

  return {
    origin: getEye(camera),
    direction: normalize([0, 1, 2].map(
      (axis) => -back[axis] + right[axis] * sideways + up[axis] * upwards,
    ) as Vec3),
  };
};

export const hitPlane = (ray: Ray, height: number): Vec3 | undefined => {
  if (Math.abs(ray.direction[2]) <= 1e-6) {
    return undefined;
  }

  const t = (height - ray.origin[2]) / ray.direction[2];

  return Number.isFinite(t) && t > 0
    ? ([0, 1, 2].map((axis) => ray.origin[axis] + ray.direction[axis] * t) as Vec3)
    : undefined;
};

const PICK_STEP = 2.5;
const PICK_STEPS = 24000;
const PICK_BISECTIONS = 20;

export const pickGround = (
  ray: Ray,
  groundHeight: GroundHeight,
  isOnMap: (x: number, y: number) => boolean,
): Vec3 | undefined => {
  const at = (t: number): Vec3 => [0, 1, 2].map((axis) => ray.origin[axis] + ray.direction[axis] * t) as Vec3;
  const clearance = (t: number): number | undefined => {
    const point = at(t);

    return isOnMap(point[0], point[1]) ? point[2] - groundHeight(point[0], point[1]) : undefined;
  };
  let previous: [number, number] | undefined;

  for (let step = 0; step < PICK_STEPS; step++) {
    const t = step * PICK_STEP;
    const gap = clearance(t);

    if (gap === undefined) {
      previous = undefined;
      continue;
    }
    if (previous && previous[1] > 0 && gap <= 0) {
      let [low, high] = [previous[0], t];

      for (let halving = 0; halving < PICK_BISECTIONS; halving++) {
        const middle = (low + high) / 2;
        const middleGap = clearance(middle);

        if (middleGap === undefined) {
          break;
        }
        if (middleGap > 0) {
          low = middle;
        } else {
          high = middle;
        }
      }
      return at((low + high) / 2);
    }
    previous = [t, gap];
  }
  return undefined;
};

export const stepZoom = (distance: number, lines: number, minDistance: number, maxDistance: number): number => {
  if (!Number.isFinite(lines) || lines === 0) {
    return distance;
  }

  const proportional = distance * Math.pow(ZOOM_PER_LINE, -lines);
  const floor = minDistance * MIN_ZOOM_STEP_OF_MIN_DISTANCE * Math.abs(lines);
  const next = lines > 0 ? Math.min(proportional, distance - floor) : Math.max(proportional, distance + floor);

  return Number.isFinite(next) ? clamp(next, minDistance, maxDistance) : distance;
};

export const getGroundInset = (camera: RtsCameraState): number => {
  const ground = camera.focus[2];
  const centre = hitPlane(getPointerRay(camera, 0.5, 0.5, 1), ground);
  const near = hitPlane(getPointerRay(camera, 0.5, GROUND_INSET_SCREEN_FRACTION, 1), ground);

  return centre && near ? Math.hypot(centre[0] - near[0], centre[1] - near[1]) : 0;
};

export const limitPanInset = (inset: number, extentX: number): number =>
  !Number.isFinite(inset) ? 0 : Number.isFinite(extentX) && inset > extentX * 0.25 ? 0 : inset;

const clampToBounds = (camera: RtsCameraState, focus: Vec3): Vec3 => {
  const bounds = camera.panBounds;

  if (!bounds) {
    return focus;
  }

  const inset = limitPanInset(getGroundInset(camera), bounds[2] - bounds[0]);
  const shrink = (low: number, high: number, value: number) => {
    const axisInset = Math.max(Math.min(inset, (high - low) / 2), 0);

    return clamp(value, low + axisInset, high - axisInset);
  };

  return [shrink(bounds[0], bounds[2], focus[0]), shrink(bounds[1], bounds[3], focus[1]), focus[2]];
};

const getGroundAxes = (camera: RtsCameraState): [Vec3, Vec3] => {
  const back = getTowardsEye(camera);
  const forward = normalize([-back[0], -back[1], 0]);

  return [forward, cross(forward, [0, 0, 1])];
};

export const panCamera = (camera: RtsCameraState, seconds: number, forward: number, right: number): void => {
  if (!(seconds > 0) || (forward === 0 && right === 0)) {
    return;
  }

  const [forwardAxis, rightAxis] = getGroundAxes(camera);
  const step = Math.max(camera.distance * PAN_SPEED_PER_DISTANCE, MIN_PAN_PER_SECOND) * seconds;
  const focus = clampToBounds(camera, [
    camera.focus[0] + (forwardAxis[0] * forward + rightAxis[0] * right) * step,
    camera.focus[1] + (forwardAxis[1] * forward + rightAxis[1] * right) * step,
    camera.focus[2],
  ]);

  if (focus.every(Number.isFinite)) {
    camera.focus = focus;
    camera.zoomAnchor = undefined;
  }
};

export const setPanInput = (camera: RtsCameraState, forward: number, right: number): void => {
  const length = Math.hypot(forward, right);

  camera.panInput = !Number.isFinite(length)
    ? [0, 0]
    : length > 1
      ? [forward / length, right / length]
      : [forward, right];
};

const approach = (current: [number, number], target: [number, number], seconds: number): [number, number] => {
  const delta = [target[0] - current[0], target[1] - current[1]];
  const distance = Math.hypot(delta[0], delta[1]);

  if (!Number.isFinite(distance) || distance === 0) {
    return target;
  }

  const isSpeedingUp = Math.hypot(...target) > Math.hypot(...current);
  const step = (isSpeedingUp ? PAN_ACCELERATION : PAN_DECELERATION) * seconds;

  return distance <= step
    ? target
    : [current[0] + (delta[0] * step) / distance, current[1] + (delta[1] * step) / distance];
};

const holdZoomAnchor = (camera: RtsCameraState, previousDistance: number): void => {
  const anchor = camera.zoomAnchor;

  if (!anchor || !(previousDistance > 0)) {
    return;
  }

  const scale = camera.distance / previousDistance;
  const focus = [0, 1, 2].map((axis) => anchor[axis] + (camera.focus[axis] - anchor[axis]) * scale) as Vec3;

  if (focus.every(Number.isFinite)) {
    camera.focus = focus;
    camera.isFocusHeld = true;
  }
};

export const zoomCamera = (camera: RtsCameraState, lines: number, anchor?: Vec3): void => {
  camera.zoomTarget = stepZoom(camera.zoomTarget, lines, camera.minDistance, camera.maxDistance);
  camera.zoomAnchor = anchor;
};

export const snapZoom = (camera: RtsCameraState): void => {
  const previousDistance = camera.distance;

  camera.distance = camera.zoomTarget;
  holdZoomAnchor(camera, previousDistance);
  camera.zoomAnchor = undefined;
};

export const rotateCamera = (camera: RtsCameraState, dx: number, dy: number): void => {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
    return;
  }

  const yaw = camera.yaw - dx * RADIANS_PER_PIXEL * ROTATE_SENSITIVITY;

  camera.yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
  camera.pitch = clamp(camera.pitch + dy * RADIANS_PER_PIXEL * ROTATE_SENSITIVITY, MIN_PITCH, MAX_PITCH);
  camera.zoomAnchor = undefined;
};

export const setPitch = (camera: RtsCameraState, pitch: number): void => {
  if (Number.isFinite(pitch)) {
    camera.pitch = clamp(pitch, MIN_PITCH, MAX_PITCH);
  }
};

const isCameraMoving = (camera: RtsCameraState): boolean =>
  camera.distance !== camera.zoomTarget ||
  camera.panVelocity[0] !== 0 ||
  camera.panVelocity[1] !== 0 ||
  camera.panInput[0] !== 0 ||
  camera.panInput[1] !== 0;

export const updateCamera = (camera: RtsCameraState, seconds: number): boolean => {
  if (!(seconds > 0)) {
    return isCameraMoving(camera);
  }

  const dt = Math.min(seconds, MAX_FRAME_SECONDS);
  const previous = camera.panVelocity;

  camera.panVelocity = approach(previous, camera.panInput, dt);

  const forward = (previous[0] + camera.panVelocity[0]) / 2;
  const right = (previous[1] + camera.panVelocity[1]) / 2;

  panCamera(camera, dt, forward, right);

  const gap = camera.zoomTarget - camera.distance;
  const previousDistance = camera.distance;

  if (Math.abs(gap) <= Math.max(Math.abs(camera.zoomTarget) * ZOOM_SNAP_FRACTION, Number.EPSILON)) {
    camera.distance = camera.zoomTarget;
    holdZoomAnchor(camera, previousDistance);
    camera.zoomAnchor = undefined;
  } else {
    camera.distance += gap * clamp(1 - Math.exp(-ZOOM_RESPONSE * dt), 0, 1);
    holdZoomAnchor(camera, previousDistance);
  }
  return isCameraMoving(camera);
};

const LEVEL_STEPS = 4000;

const getFootprintHeights = (
  groundHeight: GroundHeight,
  x: number,
  y: number,
  radius: number,
): { average: number; highest: number } => {
  const last = GROUND_FOOTPRINT_SAMPLES - 1;
  let sum = 0;
  let weights = 0;
  let highest = -Infinity;

  for (let row = 0; row <= last; row++) {
    const v = (row / last) * 2 - 1;

    for (let column = 0; column <= last; column++) {
      const u = (column / last) * 2 - 1;
      const weight = (1.0001 - Math.abs(u)) * (1.0001 - Math.abs(v));
      const height = groundHeight(x + u * radius, y + v * radius);

      sum += height * weight;
      weights += weight;
      highest = Math.max(highest, height);
    }
  }
  return { average: sum / weights, highest };
};

const getFootprintRadius = (camera: RtsCameraState): number =>
  Math.max(camera.distance * Math.cos(camera.pitch) * GROUND_FOOTPRINT_OF_REACH, MIN_GROUND_FOOTPRINT);

export const getFocusGround = (camera: RtsCameraState, groundHeight: GroundHeight): number => {
  const radius = getFootprintRadius(camera);
  const eye = getEye(camera);
  const aroundFocus = getFootprintHeights(groundHeight, camera.focus[0], camera.focus[1], radius).average;
  const aroundEye = getFootprintHeights(groundHeight, eye[0], eye[1], radius).highest;

  return Math.max(aroundFocus, aroundEye + EYE_EASED_CLEARANCE - camera.distance * Math.sin(camera.pitch));
};

const levelAlongView = (camera: RtsCameraState, groundHeight: GroundHeight): boolean => {
  const eye = getEye(camera);
  const back = getTowardsEye(camera);
  const focusAt = (distance: number): Vec3 => [0, 1, 2].map((axis) => eye[axis] - back[axis] * distance) as Vec3;
  const isAbove = (distance: number) => {
    const focus = focusAt(distance);

    return focus[2] > groundHeight(focus[0], focus[1]);
  };
  const clearance = camera.focus[2] - groundHeight(camera.focus[0], camera.focus[1]);

  if (!(Math.abs(clearance) > 1e-3)) {
    return false;
  }

  const startsAbove = clearance > 0;
  const step = startsAbove === back[2] > 0 ? PICK_STEP : -PICK_STEP;
  let previous = camera.distance;

  for (let count = 1; count <= LEVEL_STEPS; count++) {
    const next = camera.distance + step * count;

    if (next < camera.minDistance || next > camera.maxDistance) {
      return false;
    }
    if (isAbove(next) !== startsAbove) {
      let [outside, inside] = [previous, next];

      for (let halving = 0; halving < PICK_BISECTIONS; halving++) {
        const middle = (outside + inside) / 2;

        if (isAbove(middle) === startsAbove) {
          outside = middle;
        } else {
          inside = middle;
        }
      }

      const distance = (outside + inside) / 2;
      const focus = focusAt(distance);

      camera.zoomTarget = clamp(camera.zoomTarget + distance - camera.distance, camera.minDistance, camera.maxDistance);
      camera.distance = distance;
      camera.focus = [focus[0], focus[1], groundHeight(focus[0], focus[1])];
      return true;
    }
    previous = next;
  }
  return false;
};

const easeFocusHeight = (camera: RtsCameraState, target: number, seconds: number): boolean => {
  const settle = () => {
    camera.focus = [camera.focus[0], camera.focus[1], target];
    camera.focusClimb = 0;
    camera.focusGround = target;
    return false;
  };

  if (seconds === 0) {
    return Math.abs(camera.focus[2] - target) >= FOCUS_HEIGHT_SETTLED || camera.focusClimb !== 0;
  }
  if (!Number.isFinite(seconds)) {
    return settle();
  }

  const omega = FOCUS_HEIGHT_RESPONSE;
  const previous = camera.focusGround ?? target;
  const slope = (target - previous) / seconds;
  const trail = (2 * slope) / omega;
  const offset = camera.focus[2] - (previous - trail);
  const relativeClimb = camera.focusClimb - slope;
  const lead = relativeClimb + omega * offset;
  const decay = Math.exp(-omega * seconds);
  const height = target - trail + (offset + lead * seconds) * decay;
  const climb = slope + (relativeClimb - omega * lead * seconds) * decay;

  if (!Number.isFinite(height) || !Number.isFinite(climb)) {
    return settle();
  }
  if (Math.abs(height - target) < FOCUS_HEIGHT_SETTLED && Math.abs(climb) < FOCUS_HEIGHT_SETTLED) {
    return settle();
  }
  camera.focus = [camera.focus[0], camera.focus[1], height];
  camera.focusClimb = climb;
  camera.focusGround = target;
  return true;
};

export const keepAboveGround = (camera: RtsCameraState, groundHeight: GroundHeight, seconds?: number): boolean => {
  const before = [...camera.focus, camera.pitch, camera.distance].join();
  let isEasing = false;

  if (camera.zoomAnchor) {
    camera.focusClimb = 0;
    camera.focusGround = undefined;
  } else {
    if (camera.isFocusHeld) {
      const radius = getFootprintRadius(camera);

      levelAlongView(camera, (x, y) => getFootprintHeights(groundHeight, x, y, radius).average);
      camera.focusClimb = 0;
      camera.isFocusHeld = false;
    }
    isEasing = easeFocusHeight(camera, getFocusGround(camera, groundHeight), seconds === undefined ? Infinity : Math.max(seconds, 0));
  }

  const eye = getEye(camera);
  const shortfall = groundHeight(eye[0], eye[1]) + EYE_CLEARANCE - eye[2];

  if (shortfall > 0) {
    camera.focus = [camera.focus[0], camera.focus[1], camera.focus[2] + shortfall];
    camera.focusClimb = Math.max(camera.focusClimb, 0);
  }
  return isEasing || before !== [...camera.focus, camera.pitch, camera.distance].join();
};

export const frameMap = (
  camera: RtsCameraState,
  playable: readonly [number, number, number, number],
  groundHeight: GroundHeight,
): void => {
  const [minX, minY, maxX, maxY] = playable;
  const x = (minX + maxX) / 2;
  const y = (minY + maxY) / 2;
  const wanted = clamp(Math.hypot(maxX - minX, maxY - minY) * 0.6, 40, 3000);

  camera.focus = [x, y, groundHeight(x, y)];
  camera.yaw = 0;
  camera.pitch = DEFAULT_PITCH;
  camera.panBounds = [minX, minY, maxX, maxY];
  camera.panVelocity = [0, 0];
  camera.zoomAnchor = undefined;
  for (let step = 0; step < 64; step++) {
    const ratio = camera.zoomTarget / wanted;

    if (ratio > 0.99 && ratio < 1.01) {
      break;
    }
    camera.zoomTarget = stepZoom(camera.zoomTarget, ratio > 1 ? 1 : -1, camera.minDistance, camera.maxDistance);
  }
  camera.distance = camera.zoomTarget;
};

export const jumpTo = (camera: RtsCameraState, point: Vec3): void => {
  const focus = clampToBounds(camera, point);

  if (focus.every(Number.isFinite)) {
    camera.focus = focus;
    camera.zoomAnchor = undefined;
  }
};

export const resetOrientation = (camera: RtsCameraState): void => {
  camera.yaw = 0;
  camera.pitch = DEFAULT_PITCH;
  camera.zoomAnchor = undefined;
};

export const dragGround = (camera: RtsCameraState, grabbed: Vec3, ray: Ray): void => {
  const under = hitPlane(ray, grabbed[2]);

  if (!under) {
    return;
  }
  jumpTo(camera, [
    camera.focus[0] + grabbed[0] - under[0],
    camera.focus[1] + grabbed[1] - under[1],
    camera.focus[2],
  ]);
};
