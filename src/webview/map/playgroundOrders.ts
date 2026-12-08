import type { Vec3 } from '../../formats/w3d/w3dPose';
import { getArcControlPoints, getFlightSeconds } from '../../game/objects/projectileArc';
import type { UnitLocomotion, UnitWeapon } from '../../game/objects/unitProfile';
import {
  findFiringPoint,
  getReach,
  getSurfaceGap,
  stepTowards,
  turnInPlace,
  wrapAngle,
} from '../../game/objects/unitMotion';
import type { MotionStep } from '../../game/objects/unitMotion';
import {
  advanceWeapon,
  createWeaponClock,
  getLaunchSpeed,
  getWeaponPhase,
  interruptWeapon,
  listWeaponConditions,
  startAttack,
} from '../../game/objects/weaponCycle';
import { MAX_PROJECTILES, findComposition, findTemplate, playground } from './playgroundStore';
import type { PlaygroundAction, PlaygroundInstance, PlaygroundOrder, PlaygroundTemplate } from './playgroundStore';

export interface OrdersHost {
  groundHeight(x: number, y: number): number;
  getShooters(instance: PlaygroundInstance): Vec3[];
  fireEffect(name: string, at: Vec3): void;
}

export interface UnitCombat {
  locomotion?: UnitLocomotion;
  rangeWeapon?: UnitWeapon;
  firingWeapon?: UnitWeapon;
  radius: number;
}

export const DUMMY_RADIUS = 3;
const LAUNCH_HEIGHT = 12;
const AIM_HEIGHT = 10;
export const HIT_SECONDS = 0.18;
const MAX_STEP_SECONDS = 0.25;
const MIN_AIM_TOLERANCE = (2 * Math.PI) / 180;
const REACH_MARGIN = 0.1;

const findInstance = (id: number) => playground.instances.find((instance) => instance.id === id);

export const findMemberTemplate = (template: string): string | undefined =>
  findComposition(template, [])?.parts.find((part) => part.placement.kind === 'slot' && part.object)?.object;

const hasAnswered = (template: PlaygroundTemplate | undefined): template is PlaygroundTemplate =>
  template?.scene !== undefined || template?.reason !== undefined;

export const getUnitCombat = (instance: PlaygroundInstance): UnitCombat | undefined => {
  if (instance.isDummy) {
    return { radius: DUMMY_RADIUS };
  }

  const template = findTemplate(instance.template);

  if (!hasAnswered(template)) {
    return undefined;
  }

  const memberName = findMemberTemplate(instance.template);
  const memberTemplate = memberName ? findTemplate(memberName) : undefined;

  if (memberName && !hasAnswered(memberTemplate)) {
    return undefined;
  }

  const own = template.unit;
  const member = memberTemplate?.unit;

  return {
    locomotion: own?.locomotion ?? member?.locomotion,
    rangeWeapon: own?.weapon ?? member?.weapon,
    firingWeapon: member?.weapon ?? own?.weapon,
    radius: own?.radius ?? 0,
  };
};

export const listActionConditions = (action: PlaygroundAction | undefined): string[] =>
  action
    ? [
        ...(action.isMoving ? ['MOVING'] : []),
        ...(action.turning > 0 ? ['TURN_LEFT'] : action.turning < 0 ? ['TURN_RIGHT'] : []),
        ...(action.turning > 0 && action.isHighSpeed ? ['TURN_LEFT_HIGH_SPEED'] : []),
        ...(action.turning < 0 && action.isHighSpeed ? ['TURN_RIGHT_HIGH_SPEED'] : []),
        ...(action.isAttacking ? ['ATTACKING'] : []),
        ...(action.weapon ? listWeaponConditions(action.weapon.slot, action.weapon.phase) : []),
      ]
    : [];

export const giveOrder = (instance: PlaygroundInstance, order: PlaygroundOrder | undefined): void => {
  endOrder(instance, order);
  if (!order) {
    instance.weaponClock = undefined;
  }
};

const endOrder = (instance: PlaygroundInstance, order: PlaygroundOrder | undefined) => {
  instance.order = order;
  instance.playing = undefined;
  if (!order) {
    instance.action = undefined;
  }
};

const fire = (instance: PlaygroundInstance, target: PlaygroundInstance, weapon: UnitWeapon, at: number, host: OrdersHost) => {
  instance.shots = (instance.shots ?? 0) + 1;

  const [cx, cy] = instance.position;
  const shooters = host.getShooters(instance);
  const aim: Vec3 = [target.position[0], target.position[1], target.position[2] + AIM_HEIGHT];

  if (weapon.isMelee || !shooters.length) {
    if (weapon.fireFx) {
      host.fireEffect(weapon.fireFx, weapon.isMelee ? target.position : instance.position);
    }
    target.hitUntil = at + HIT_SECONDS;
    return;
  }
  for (const shooter of shooters) {
    const from: Vec3 = [shooter[0], shooter[1], shooter[2] + LAUNCH_HEIGHT];
    const end: Vec3 = [aim[0] + (shooter[0] - cx) * 0.15, aim[1] + (shooter[1] - cy) * 0.15, aim[2]];
    const distance = Math.hypot(end[0] - from[0], end[1] - from[1]);

    if (weapon.fireFx) {
      host.fireEffect(weapon.fireFx, from);
    }
    if (playground.projectiles.length >= MAX_PROJECTILES) {
      continue;
    }

    const projectile = weapon.projectile;
    const points = projectile ? getArcControlPoints(projectile.arc, from, end) : [from, from, end, end];

    playground.projectiles.push({
      template: projectile?.template ?? '',
      points,
      start: at,
      seconds: getFlightSeconds(points, getLaunchSpeed(weapon, distance)),
      target: target.id,
      detonationFx: projectile?.detonationFx ?? (target.isDummy ? projectile?.groundHitFx : undefined),
      houseColour: instance.houseColour,
    });
  }
};

const advanceAttack = (
  instance: PlaygroundInstance,
  target: PlaygroundInstance,
  combat: UnitCombat,
  now: number,
  seconds: number,
  host: OrdersHost,
): PlaygroundAction | undefined => {
  const { rangeWeapon, firingWeapon, locomotion } = combat;
  const targetCombat = getUnitCombat(target);

  if (!rangeWeapon || !firingWeapon) {
    return undefined;
  }

  const from = { x: instance.position[0], y: instance.position[1] };
  const to = { x: target.position[0], y: target.position[1] };
  const targetRadius = targetCombat?.radius ?? 0;
  const reach = getReach(rangeWeapon);

  if (getSurfaceGap(from, combat.radius, to, targetRadius) > reach) {
    if (!locomotion) {
      return undefined;
    }

    const goal = findFiringPoint(from, combat.radius, to, targetRadius, reach, reach * REACH_MARGIN);
    const step = stepTowards({ ...from, angle: instance.angle, speed: instance.action?.speed }, goal, locomotion, seconds);

    instance.position = [step.x, step.y, host.groundHeight(step.x, step.y)];
    instance.angle = step.angle;
    instance.weaponClock = instance.weaponClock && interruptWeapon(instance.weaponClock);
    return { ...toMotionAction(step), isAttacking: true };
  }

  const bearing = Math.atan2(to.y - from.y, to.x - from.x);
  const turned = locomotion
    ? turnInPlace({ ...from, angle: instance.angle, speed: instance.action?.speed }, bearing, locomotion, seconds)
    : undefined;

  if (turned) {
    instance.angle = turned.angle;
  }

  const isFacing = !turned || Math.abs(wrapAngle(bearing - instance.angle)) <= Math.max(firingWeapon.aimDelta, MIN_AIM_TOLERANCE);

  if (turned && !isFacing) {
    return { ...toMotionAction(turned), isAttacking: true };
  }

  const kept = instance.weaponClock;
  const clock = kept?.target === target.id ? kept : startAttack(kept ?? createWeaponClock(firingWeapon), now, target.id);
  const advanced = advanceWeapon(clock, firingWeapon, now);

  instance.weaponClock = advanced.clock;
  advanced.shots.forEach((at) => fire(instance, target, firingWeapon, at, host));
  return {
    isMoving: false,
    turning: 0,
    isAttacking: true,
    weapon: { slot: firingWeapon.slot, phase: getWeaponPhase(advanced.clock, firingWeapon, now) },
  };
};

const toMotionAction = ({ isMoving, turning, isHighSpeed, speed }: MotionStep): PlaygroundAction => ({
  isMoving,
  turning,
  isAttacking: false,
  ...(isHighSpeed ? { isHighSpeed } : {}),
  ...(speed ? { speed } : {}),
});

const landProjectiles = (now: number, host: OrdersHost) => {
  playground.projectiles = playground.projectiles.filter((projectile) => {
    if (now < projectile.start + projectile.seconds) {
      return true;
    }

    const end = projectile.points[3];
    const target = findInstance(projectile.target);

    if (projectile.detonationFx) {
      host.fireEffect(projectile.detonationFx, end);
    }
    if (target) {
      target.hitUntil = now + HIT_SECONDS;
    }
    return false;
  });
};

export const advanceOrders = (now: number, seconds: number, host: OrdersHost): boolean => {
  const step = Math.min(Math.max(seconds, 0), MAX_STEP_SECONDS);

  for (const instance of playground.instances) {
    const order = instance.order;
    const combat = order && getUnitCombat(instance);

    if (!order) {
      continue;
    }
    if (!combat) {
      continue;
    }
    if (order.kind === 'move') {
      if (!combat.locomotion) {
        endOrder(instance, undefined);
        continue;
      }

      const moved = stepTowards(
        { x: instance.position[0], y: instance.position[1], angle: instance.angle, speed: instance.action?.speed },
        order,
        combat.locomotion,
        step,
      );

      instance.position = [moved.x, moved.y, host.groundHeight(moved.x, moved.y)];
      instance.angle = moved.angle;
      instance.action = toMotionAction(moved);
      if (moved.hasArrived) {
        endOrder(instance, undefined);
      }
      continue;
    }
    if (order.kind === 'turn') {
      const turned = combat.locomotion
        ? turnInPlace(
            { x: instance.position[0], y: instance.position[1], angle: instance.angle, speed: instance.action?.speed },
            order.angle,
            combat.locomotion,
            step,
          )
        : undefined;

      instance.angle = turned?.angle ?? wrapAngle(order.angle);
      instance.action = turned && toMotionAction(turned);
      if (!turned || turned.hasArrived) {
        endOrder(instance, undefined);
      }
      continue;
    }

    const target = findInstance(order.target);
    const action = target && target !== instance ? advanceAttack(instance, target, combat, now, step, host) : undefined;

    if (action) {
      instance.action = action;
    } else {
      endOrder(instance, undefined);
    }
  }
  landProjectiles(now, host);
  return (
    playground.projectiles.length > 0 ||
    playground.instances.some((instance) => instance.order || (instance.hitUntil ?? 0) > now)
  );
};
