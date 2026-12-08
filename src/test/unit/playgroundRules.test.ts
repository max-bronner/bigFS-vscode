import * as assert from 'assert';
import { getArcControlPoints, getFlightSeconds, getPointOnArc } from '../../game/objects/projectileArc';
import { findFiringPoint, getReach, getSurfaceGap, stepTowards } from '../../game/objects/unitMotion';
import type { ProjectileArc, UnitLocomotion, UnitWeapon } from '../../game/objects/unitProfile';
import {
  advanceWeapon,
  createWeaponClock,
  getLaunchSpeed,
  getWeaponPhase,
  interruptWeapon,
  listWeaponConditions,
  startAttack,
} from '../../game/objects/weaponCycle';
import type { WeaponClock } from '../../game/objects/weaponCycle';
import { findNearestObject, isPlaceable, selectInBox, spreadAround, toScreenBox } from '../../webview/map/playgroundGeometry';

const weapon = (changes: Partial<UnitWeapon> = {}): UnitWeapon => ({
  name: 'TestBow',
  slot: 0,
  range: 200,
  minimumRange: 0,
  isMelee: false,
  preAttackDelay: 0,
  preAttackType: 'PER_SHOT',
  delayBetweenShots: 0,
  firingDuration: 0,
  clipSize: 0,
  clipReloadTime: 0,
  aimDelta: 0,
  weaponSpeed: 300,
  minWeaponSpeed: 0,
  maxWeaponSpeed: 0,
  scalesWeaponSpeed: false,
  ...changes,
});

const runWeapon = (fired: UnitWeapon, start: number, end: number, step = 1 / 30) => {
  let clock: WeaponClock = startAttack(createWeaponClock(fired), start);
  const shots: number[] = [];

  for (let now = start; now <= end + 1e-9; now += step) {
    const advanced = advanceWeapon(clock, fired, now);

    clock = advanced.clock;
    shots.push(...advanced.shots);
  }
  return { clock, shots: shots.map((at) => Math.round(at * 1000) / 1000) };
};

suite('Playground movement', () => {
  const TURN_THRESHOLD = (15 * Math.PI) / 180;
  const locomotion: UnitLocomotion = { speed: 30, turnRate: Math.PI / 2, turnThreshold: TURN_THRESHOLD, arrivalDistance: 1 };

  test('a unit facing away turns in place before it sets off, under way and so moving', () => {
    const first = stepTowards({ x: 0, y: 0, angle: 0.01 }, { x: -100, y: 0 }, locomotion, 1);

    assert.strictEqual(first.isMoving, true);
    assert.strictEqual(first.speed, 0);
    assert.strictEqual(first.x, 0);
    assert.ok(Math.abs(first.angle - (0.01 + Math.PI / 2)) < 1e-9);
    assert.strictEqual(first.turning, 1);

    const second = stepTowards(first, { x: -100, y: 0 }, locomotion, 1);

    assert.ok(Math.abs(Math.abs(second.angle) - Math.PI) < 1e-9);
    assert.ok(second.isMoving, 'facing within the threshold, it sets off');
  });

  test('a unit facing its goal goes straight at its speed and stops on the point', () => {
    const step = stepTowards({ x: 0, y: 0, angle: 0 }, { x: 100, y: 0 }, locomotion, 0.5);

    assert.strictEqual(step.x, 15);
    assert.strictEqual(step.isMoving, true);
    assert.strictEqual(step.turning, 0);

    const last = stepTowards({ x: 95, y: 0, angle: 0 }, { x: 100, y: 0 }, locomotion, 1);

    assert.strictEqual(last.x, 100);
    assert.strictEqual(last.hasArrived, true);
  });

  test('a unit facing just inside the threshold moves while it finishes turning', () => {
    const step = stepTowards({ x: 0, y: 0, angle: TURN_THRESHOLD * 0.9 }, { x: 100, y: 0 }, { ...locomotion, turnRate: 0.01 }, 1);

    assert.ok(step.isMoving);
    assert.strictEqual(step.turning, 0, 'a heading error inside the threshold shows no turn');
  });

  test('a turn past the threshold shows, its own threshold read; one under it shows none', () => {
    const wide = { ...locomotion, turnThreshold: Math.PI / 4 };

    assert.strictEqual(stepTowards({ x: 0, y: 0, angle: 0.5 }, { x: 100, y: 0 }, locomotion, 0.01).turning, -1);
    assert.strictEqual(stepTowards({ x: 0, y: 0, angle: 0.5 }, { x: 100, y: 0 }, wide, 0.01).turning, 0);
    assert.ok(stepTowards({ x: 0, y: 0, angle: 0.5 }, { x: 100, y: 0 }, wide, 0.01).isMoving);
  });

  test('a unit stops within its close enough distance', () => {
    const loose = { ...locomotion, arrivalDistance: 20 };

    assert.strictEqual(stepTowards({ x: 85, y: 0, angle: 0 }, { x: 100, y: 0 }, loose, 0.01).hasArrived, true);
    assert.strictEqual(stepTowards({ x: 85, y: 0, angle: 0 }, { x: 100, y: 0 }, locomotion, 0.01).hasArrived, false);
  });
});

suite('Playground weapon cycle', () => {
  test('a clip of one winds up once where it stands, then fires after each reload', () => {
    const bow = weapon({ preAttackDelay: 1, preAttackType: 'PER_POSITION', clipSize: 1, clipReloadTime: 1.75 });
    const { shots } = runWeapon(bow, 10, 15);

    assert.deepStrictEqual(shots, [11, 12.75, 14.5]);
  });

  test('a wind-up before every shot and a delay between them time a sword', () => {
    const sword = weapon({ isMelee: true, preAttackDelay: 0.6, delayBetweenShots: 0.6, firingDuration: 1 });
    const { shots } = runWeapon(sword, 0, 3.1);

    assert.deepStrictEqual(shots, [0.6, 1.8, 3]);
  });

  test('a wind-up only before the first shot at a target', () => {
    const { shots } = runWeapon(weapon({ preAttackDelay: 0.5, preAttackType: 'PER_ATTACK', delayBetweenShots: 1 }), 0, 3);

    assert.deepStrictEqual(shots, [0.5, 1.5, 2.5]);
  });

  test('moving off ends a wind-up, and a weapon winding up per position winds up again', () => {
    const bow = weapon({ preAttackDelay: 1, preAttackType: 'PER_POSITION', clipSize: 1, clipReloadTime: 0.5 });
    const fired = advanceWeapon(startAttack(createWeaponClock(bow), 0), bow, 1);

    assert.deepStrictEqual(fired.shots, [1]);

    const moved = interruptWeapon(advanceWeapon(fired.clock, bow, 1.6).clock);
    const again = advanceWeapon(startAttack(moved, 2), bow, 2.9);

    assert.deepStrictEqual(again.shots, [], 'the wind-up starts again from where it stopped');
    assert.deepStrictEqual(advanceWeapon(again.clock, bow, 3).shots, [3]);
  });

  test('the phases follow the cycle: wind-up, firing, reloading, as the conditions name them', () => {
    const bow = weapon({ preAttackDelay: 1, clipSize: 1, clipReloadTime: 2, firingDuration: 0 });
    const at = (now: number) => {
      const { clock } = runWeapon(bow, 0, now + 0.04);

      return getWeaponPhase(clock, bow, now);
    };

    assert.strictEqual(at(0.5), 'preAttack');
    assert.strictEqual(at(1.02), 'firing');
    assert.strictEqual(at(1.1), 'reloading', 'a reload outranks the shot from the frame after it');
    assert.strictEqual(at(2), 'reloading');
    assert.deepStrictEqual(listWeaponConditions(0, 'reloading'), ['RELOADING_A', 'FIRING_OR_RELOADING_A', 'USING_WEAPON_A']);
    assert.deepStrictEqual(listWeaponConditions(1, 'firing'), [
      'FIRING_B',
      'FIRING_OR_PREATTACK_B',
      'FIRING_OR_RELOADING_B',
      'USING_WEAPON_B',
    ]);
  });

  test('a firing duration holds FIRING, and a delay between shots shows between them', () => {
    const sword = weapon({ delayBetweenShots: 2, firingDuration: 0.8 });
    const { clock } = runWeapon(sword, 0, 0.5);

    assert.strictEqual(getWeaponPhase(clock, sword, 0.5), 'firing');
    assert.strictEqual(getWeaponPhase(clock, sword, 1.2), 'betweenShots');
  });

  test('a shot of no firing duration shows FIRING for one 30 Hz frame, then between shots', () => {
    const bow = weapon({ delayBetweenShots: 1 });
    const { clock } = runWeapon(bow, 0, 0);

    assert.strictEqual(getWeaponPhase(clock, bow, 0.02), 'firing');
    assert.strictEqual(getWeaponPhase(clock, bow, 0.1), 'betweenShots');
  });

  test('a scaled shot leaves faster with distance, up to its cap', () => {
    const lob = weapon({ scalesWeaponSpeed: true, weaponSpeed: 300, minWeaponSpeed: 200, maxWeaponSpeed: 400, range: 300 });

    assert.strictEqual(getLaunchSpeed(lob, 0), 200);
    assert.strictEqual(getLaunchSpeed(lob, 10), 200 + (100 / 300) * 100);
    assert.strictEqual(getLaunchSpeed(lob, 200), 400);
    assert.strictEqual(getLaunchSpeed(weapon(), 200), 300);
  });
});

suite('Playground range', () => {
  test('a ranged weapon reaches its range less the trim, past both bodies', () => {
    assert.strictEqual(getReach({ range: 100, isMelee: false }), 97.5);
    assert.strictEqual(getReach({ range: 10, isMelee: true }), 10);
    assert.strictEqual(getSurfaceGap({ x: 0, y: 0 }, 10, { x: 100, y: 0 }, 5), 85);
  });

  test('a unit out of reach closes to where the gap is its reach, and one in reach stays', () => {
    const point = findFiringPoint({ x: 0, y: 0 }, 10, { x: 300, y: 0 }, 5, 100);

    assert.deepStrictEqual(point, { x: 185, y: 0 });
    assert.ok(Math.abs(getSurfaceGap(point, 10, { x: 300, y: 0 }, 5) - 100) < 1e-9);
    assert.deepStrictEqual(findFiringPoint({ x: 200, y: 0 }, 10, { x: 300, y: 0 }, 5, 100), { x: 200, y: 0 });
    assert.deepStrictEqual(findFiringPoint({ x: 0, y: 0 }, 10, { x: 300, y: 0 }, 5, 100, 10), { x: 195, y: 0 });
  });
});

suite('Playground selection and placement', () => {
  const objects = [
    { id: 1, at: [100, 100] as const },
    { id: 2, at: [300, 100] as const },
    { id: 3, at: undefined },
    { id: 4, at: [150, 180] as const },
  ];

  test('a box selects the objects whose foot it holds, dragged either way', () => {
    assert.deepStrictEqual(selectInBox(objects, toScreenBox([90, 90], [160, 200])), [1, 4]);
    assert.deepStrictEqual(selectInBox(objects, toScreenBox([160, 200], [90, 90])), [1, 4]);
    assert.deepStrictEqual(selectInBox(objects, toScreenBox([100, 100], [100, 100])), [1]);
    assert.deepStrictEqual(selectInBox(objects, toScreenBox([400, 400], [500, 500])), []);
  });

  test('a click picks the nearest object within reach', () => {
    assert.strictEqual(findNearestObject(objects, [140, 170], 28), 4);
    assert.strictEqual(findNearestObject(objects, [200, 140], 28), undefined);
  });

  test('a ghost may stand on the playable area only', () => {
    const playable = [0, 0, 1000, 800] as const;

    assert.strictEqual(isPlaceable(500, 400, playable), true);
    assert.strictEqual(isPlaceable(0, 800, playable), true);
    assert.strictEqual(isPlaceable(-1, 400, playable), false);
    assert.strictEqual(isPlaceable(500, 801, playable), false);
  });

  test('a group sent to a point keeps its shape around it', () => {
    assert.deepStrictEqual(
      spreadAround(
        [
          [0, 0],
          [20, 0],
        ],
        [100, 50],
      ),
      [
        [90, 50],
        [110, 50],
      ],
    );
  });
});

suite('Playground projectile arc', () => {
  const arc: ProjectileArc = {
    firstHeight: 10,
    secondHeight: 10,
    firstPercentIndent: 0.2,
    secondPercentIndent: 0.9,
    ignoresTerrainHeight: false,
    firstPercentHeight: 0.33,
    secondPercentHeight: 0.66,
    curveFlattenMinDist: 0,
  };

  test('the control points stand over the higher end, at their indents', () => {
    const points = getArcControlPoints(arc, [0, 0, 0], [100, 0, 20]);

    assert.deepStrictEqual(points[1], [20, 0, 30]);
    assert.deepStrictEqual(points[2], [90, 0, 30]);
    assert.deepStrictEqual(getPointOnArc(points, 1), [100, 0, 20]);
  });

  test('a short shot with a flatten distance flies flat, and the flight lasts its length over its speed', () => {
    const points = getArcControlPoints({ ...arc, curveFlattenMinDist: 100 }, [0, 0, 0], [40, 0, 0]);

    assert.deepStrictEqual(points[1], [8, 0, 0]);
    assert.ok(Math.abs(getFlightSeconds(points, 20) - 2) < 1e-9);
    assert.strictEqual(getFlightSeconds(points, 0), 0);
  });
});
