import type { UnitWeapon } from './unitProfile';

export type WeaponPhase = 'preAttack' | 'firing' | 'betweenShots' | 'reloading';

export interface WeaponClock {
  windsUntil?: number;
  canFireAt: number;
  ammo: number;
  isReloading: boolean;
  lastShot?: number;
  shotsAtTarget: number;
  hasMoved: boolean;
  target?: number;
}

export const SHOT_FRAME_SECONDS = 1 / 30;
const MIN_CYCLE_SECONDS = 0.2;
const MAX_SHOTS_PER_ADVANCE = 16;

const SLOT_LETTERS = ['A', 'B', 'C', 'D', 'E'];

export const createWeaponClock = (weapon: UnitWeapon): WeaponClock => ({
  canFireAt: 0,
  ammo: weapon.clipSize > 0 ? weapon.clipSize : Infinity,
  isReloading: false,
  shotsAtTarget: 0,
  hasMoved: true,
});

export const startAttack = (clock: WeaponClock, now: number, target?: number): WeaponClock => ({
  ...clock,
  windsUntil: undefined,
  canFireAt: Math.max(clock.canFireAt, now),
  shotsAtTarget: 0,
  target,
});

export const interruptWeapon = (clock: WeaponClock): WeaponClock => ({ ...clock, windsUntil: undefined, hasMoved: true });

const windsUp = (clock: WeaponClock, weapon: UnitWeapon) => {
  if (weapon.preAttackDelay <= 0) {
    return false;
  }
  switch (weapon.preAttackType) {
    case 'PER_ATTACK':
      return clock.shotsAtTarget === 0;
    case 'PER_POSITION':
      return clock.hasMoved;
    case 'PER_CLIP':
      return weapon.clipSize === 0 || clock.ammo >= weapon.clipSize;
    default:
      return true;
  }
};

export const advanceWeapon = (
  clock: WeaponClock,
  weapon: UnitWeapon,
  now: number,
): { clock: WeaponClock; shots: number[] } => {
  const next = { ...clock };
  const shots: number[] = [];

  while (shots.length < MAX_SHOTS_PER_ADVANCE) {
    if (next.windsUntil === undefined) {
      if (now < next.canFireAt) {
        break;
      }
      const readyAt = Math.max(next.canFireAt, next.lastShot ?? -Infinity);

      next.isReloading = false;
      next.windsUntil = windsUp(next, weapon) ? readyAt + weapon.preAttackDelay : readyAt;
    }
    if (now < next.windsUntil) {
      break;
    }

    const at = next.windsUntil;

    next.windsUntil = undefined;
    next.lastShot = at;
    next.shotsAtTarget++;
    next.hasMoved = false;
    next.ammo--;
    shots.push(at);
    if (next.ammo <= 0) {
      next.ammo = weapon.clipSize > 0 ? weapon.clipSize : Infinity;
      next.isReloading = true;
      next.canFireAt = at + weapon.clipReloadTime;
    } else {
      next.canFireAt = at + weapon.delayBetweenShots;
    }
    if (next.canFireAt <= at && !windsUp(next, weapon)) {
      next.canFireAt = at + MIN_CYCLE_SECONDS;
    }
  }
  return { clock: next, shots };
};

export const getWeaponPhase = (clock: WeaponClock, weapon: UnitWeapon, now: number): WeaponPhase => {
  if (clock.windsUntil !== undefined && now < clock.windsUntil) {
    return 'preAttack';
  }

  const sinceShot = clock.lastShot === undefined ? Infinity : now - clock.lastShot;

  if (clock.isReloading && now < clock.canFireAt && sinceShot >= SHOT_FRAME_SECONDS) {
    return 'reloading';
  }
  if (sinceShot < Math.max(weapon.firingDuration, SHOT_FRAME_SECONDS)) {
    return 'firing';
  }
  return clock.isReloading && now < clock.canFireAt ? 'reloading' : 'betweenShots';
};

export const listWeaponConditions = (slot: number, phase: WeaponPhase): string[] => {
  const letter = SLOT_LETTERS[slot] ?? 'A';
  const own = {
    preAttack: ['PREATTACK', 'FIRING_OR_PREATTACK'],
    firing: ['FIRING', 'FIRING_OR_PREATTACK', 'FIRING_OR_RELOADING'],
    betweenShots: ['BETWEEN_FIRING_SHOTS'],
    reloading: ['RELOADING', 'FIRING_OR_RELOADING'],
  }[phase];

  return [...own, 'USING_WEAPON'].map((token) => `${token}_${letter}`);
};

export interface ShotPhase {
  conditions: string[];
  start: number;
  length?: number;
}

export const listShotPhases = (slot: number, preAttackDelay: number, firingDuration: number): ShotPhase[] => [
  ...(preAttackDelay > 0
    ? [{ conditions: ['ATTACKING', ...listWeaponConditions(slot, 'preAttack')], start: 0, length: preAttackDelay }]
    : []),
  {
    conditions: ['ATTACKING', ...listWeaponConditions(slot, 'firing')],
    start: Math.max(preAttackDelay, 0),
    ...(firingDuration > 0 ? { length: firingDuration } : {}),
  },
];

export const getLaunchSpeed = (weapon: UnitWeapon, distance: number): number => {
  const band = weapon.range - weapon.minimumRange;

  if (!weapon.scalesWeaponSpeed || band <= 0 || !Number.isFinite(distance)) {
    return weapon.weaponSpeed;
  }

  const top = Math.max(weapon.weaponSpeed, weapon.minWeaponSpeed);
  const ratio = (distance * distance - weapon.minimumRange) / band;
  const speed = Math.max(ratio * (top - weapon.minWeaponSpeed) + weapon.minWeaponSpeed, weapon.minWeaponSpeed);

  return weapon.maxWeaponSpeed > 0 ? Math.min(speed, weapon.maxWeaponSpeed) : speed;
};
