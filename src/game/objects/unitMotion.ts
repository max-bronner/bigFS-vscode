import type { UnitLocomotion, UnitWeapon } from './unitProfile';

export interface MotionState {
  x: number;
  y: number;
  angle: number;
  speed?: number;
}

export interface MotionStep extends MotionState {
  isMoving: boolean;
  turning: -1 | 0 | 1;
  isHighSpeed: boolean;
  speed: number;
  hasArrived: boolean;
}

export const RANGE_TRIM = 2.5;

const TURN_EPSILON = 1e-4;

export const wrapAngle = (angle: number): number => {
  const turned = (angle + Math.PI) % (2 * Math.PI);

  return (turned < 0 ? turned + 2 * Math.PI : turned) - Math.PI;
};

export const turnTowards = (angle: number, goal: number, step: number): { angle: number; turning: -1 | 0 | 1 } => {
  const error = wrapAngle(goal - angle);

  if (Math.abs(error) <= step) {
    return { angle: wrapAngle(goal), turning: Math.abs(error) < TURN_EPSILON ? 0 : error > 0 ? 1 : -1 };
  }
  return { angle: wrapAngle(angle + Math.sign(error) * step), turning: error > 0 ? 1 : -1 };
};

const showTurn = (
  error: number,
  turning: -1 | 0 | 1,
  speed: number,
  locomotion: UnitLocomotion,
): Pick<MotionStep, 'turning' | 'isHighSpeed'> => {
  const isFast = speed > locomotion.speed / 2;
  const isShown = turning !== 0 && Math.abs(error) > locomotion.turnThreshold && (!isFast || !!locomotion.hasHighSpeedTurns);

  return { turning: isShown ? turning : 0, isHighSpeed: isShown && isFast };
};

export const turnInPlace = (state: MotionState, goal: number, locomotion: UnitLocomotion, seconds: number): MotionStep => {
  const error = wrapAngle(goal - state.angle);
  const turned = turnTowards(state.angle, goal, locomotion.turnRate * seconds);

  return {
    x: state.x,
    y: state.y,
    angle: turned.angle,
    isMoving: false,
    ...showTurn(error, turned.turning, state.speed ?? 0, locomotion),
    speed: 0,
    hasArrived: Math.abs(wrapAngle(goal - turned.angle)) < TURN_EPSILON,
  };
};

export const stepTowards = (
  state: MotionState,
  goal: { x: number; y: number },
  locomotion: UnitLocomotion,
  seconds: number,
): MotionStep => {
  const dx = goal.x - state.x;
  const dy = goal.y - state.y;
  const distance = Math.hypot(dx, dy);

  if (distance <= locomotion.arrivalDistance) {
    return { ...state, isMoving: false, turning: 0, isHighSpeed: false, speed: 0, hasArrived: true };
  }

  const bearing = Math.atan2(dy, dx);
  const error = wrapAngle(bearing - state.angle);
  const turned = turnTowards(state.angle, bearing, locomotion.turnRate * seconds);
  const isFacing = Math.abs(wrapAngle(bearing - turned.angle)) <= locomotion.turnThreshold;
  const travel = isFacing ? Math.min(locomotion.speed * seconds, distance) : 0;

  return {
    x: state.x + (dx / distance) * travel,
    y: state.y + (dy / distance) * travel,
    angle: turned.angle,
    isMoving: true,
    ...showTurn(error, turned.turning, state.speed ?? 0, locomotion),
    speed: travel > 0 && seconds > 0 ? travel / seconds : 0,
    hasArrived: distance - travel <= locomotion.arrivalDistance,
  };
};

export const getReach = (weapon: Pick<UnitWeapon, 'range' | 'isMelee'>): number =>
  Math.max(weapon.isMelee ? weapon.range : weapon.range - RANGE_TRIM, 0);

export const getSurfaceGap = (
  from: { x: number; y: number },
  fromRadius: number,
  to: { x: number; y: number },
  toRadius: number,
): number => Math.max(Math.hypot(to.x - from.x, to.y - from.y) - fromRadius - toRadius, 0);

export const findFiringPoint = (
  from: { x: number; y: number },
  fromRadius: number,
  to: { x: number; y: number },
  toRadius: number,
  reach: number,
  margin = 0,
): { x: number; y: number } => {
  if (getSurfaceGap(from, fromRadius, to, toRadius) <= reach) {
    return { x: from.x, y: from.y };
  }

  const dx = from.x - to.x;
  const dy = from.y - to.y;
  const distance = Math.hypot(dx, dy) || 1;
  const keep = Math.max(fromRadius + toRadius + reach - margin, 0);

  return { x: to.x + (dx / distance) * keep, y: to.y + (dy / distance) * keep };
};
