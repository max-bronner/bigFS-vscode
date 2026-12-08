import * as assert from 'assert';
import {
  DEFAULT_ANIMAL_WANDER,
  TEAM_OFFSET_MAX,
  chooseWander,
  createRandom,
  findFleeGoal,
  getOctagonalLength,
  getTeamOffset,
  isScanFrame,
  walkWaypointPath,
} from '../../game/objects/animalWander';
import type { AnimalWander, IdleAnimal, PathWaypoint, Random } from '../../game/objects/animalWander';

const drawsOf = (...draws: number[]): Random & { asked: number[] } => {
  const asked: number[] = [];

  return {
    asked,
    below(bound) {
      asked.push(bound);
      return Math.min(draws.shift() ?? 0, Math.max(0, bound - 1));
    },
  };
};

const WANDER: AnimalWander = { ...DEFAULT_ANIMAL_WANDER, wanderPercentage: 50, maxWanderDistance: 40, maxWanderRadius: 100 };
const AT_HOME: IdleAnimal = { x: 500, y: 500, z: 0, angle: 0, origin: { x: 500, y: 500, z: 0 } };
const anywhere = () => true;

suite('Animal wander', () => {
  test('the tether uses the engine\'s approximate 3D length, not the straight one', () => {
    const diagonal = (1.05 * 30) / Math.SQRT2;

    assert.ok(getOctagonalLength(diagonal, diagonal, 0) <= 30, 'a diagonal 1.05 times the radius out is inside');
    assert.ok(getOctagonalLength(31.5, 0, 0) > 30);
    assert.ok(getOctagonalLength(0, 0, 31.5) > 30, 'height counts');
  });

  test('a roll under the wander percentage steps forward along the facing, scaled by the draw', () => {
    const random = drawsOf(10, 15, 12);
    const choice = chooseWander(AT_HOME, WANDER, random, anywhere);

    assert.deepStrictEqual(choice, { kind: 'step', goal: { x: 524, y: 500 } });
    assert.deepStrictEqual(random.asked, [101, 31, 41], 'the roll out of 101, 31 turns, and up to the whole distance');
  });

  test('the turn draw is whole radians from -15 to 15', () => {
    const choice = chooseWander(AT_HOME, WANDER, drawsOf(0, 0, 10), anywhere);

    assert.strictEqual(choice.kind, 'step');
    if (choice.kind === 'step') {
      assert.ok(Math.abs(choice.goal.x - (500 + (1 + Math.cos(-15)) * 10)) < 1e-9);
      assert.ok(Math.abs(choice.goal.y - (500 + Math.sin(-15) * 10)) < 1e-9);
    }
  });

  test('a roll at the percentage stays, one under it goes', () => {
    const wander = { ...WANDER, wanderPercentage: 5 };

    assert.deepStrictEqual(chooseWander(AT_HOME, wander, drawsOf(5), anywhere), { kind: 'stay' });
    assert.strictEqual(chooseWander(AT_HOME, wander, drawsOf(4, 15, 5), anywhere).kind, 'step');
  });

  test('past its radius it walks home, but a salt lick out of the radius draws it instead', () => {
    const strayed = { ...AT_HOME, x: 620 };

    assert.deepStrictEqual(chooseWander(strayed, WANDER, drawsOf(0), anywhere), { kind: 'home', goal: { x: 500, y: 500 } });
    assert.deepStrictEqual(chooseWander(strayed, WANDER, drawsOf(0), anywhere, { x: 800, y: 500 }), {
      kind: 'lick',
      goal: { x: 800, y: 500 },
    });
    assert.strictEqual(chooseWander(strayed, WANDER, drawsOf(0, 15, 5), anywhere, { x: 650, y: 500 }).kind, 'step');
  });

  test('a step onto ground it may not stand on is not taken', () => {
    assert.deepStrictEqual(chooseWander(AT_HOME, WANDER, drawsOf(0, 15, 20), () => false), { kind: 'stay' });
  });

  test('the same seed makes the same walks', () => {
    const walk = (seed: number) => {
      const random = createRandom(seed);
      let animal = { ...AT_HOME };
      const goals: string[] = [];

      for (let frame = 0; frame < 200; frame++) {
        const choice = chooseWander(animal, WANDER, random, anywhere);

        if (choice.kind !== 'stay') {
          goals.push(`${choice.goal.x.toFixed(3)},${choice.goal.y.toFixed(3)}`);
          animal = { ...animal, x: choice.goal.x, y: choice.goal.y };
        }
      }
      return goals;
    };

    assert.deepStrictEqual(walk(7), walk(7));
    assert.notDeepStrictEqual(walk(7), walk(8));
    assert.ok(walk(7).length > 50, 'about half the frames set off');
  });

  test('a seeded draw stays within its bound', () => {
    const random = createRandom(1);

    for (let index = 0; index < 1000; index++) {
      const value = random.below(31);

      assert.ok(Number.isInteger(value) && value >= 0 && value < 31);
    }
    assert.strictEqual(random.below(0), 0);
  });

  test('the enemy scan runs on frames the update timer divides, never for none', () => {
    const shipped = { ...WANDER, updateTimer: 10000 };

    assert.ok(isScanFrame(0, shipped));
    assert.ok(!isScanFrame(1, shipped));
    assert.ok(isScanFrame(20000, shipped));
    assert.ok(!isScanFrame(0, { ...WANDER, updateTimer: 0 }));
  });

  test('a frightened critter runs straight away, pulled back to ground it may stand on', () => {
    assert.deepStrictEqual(findFleeGoal({ x: 100, y: 0 }, { x: 0, y: 0 }, 800, anywhere), { x: 900, y: 0 });

    const goal = findFleeGoal({ x: 100, y: 0 }, { x: 0, y: 0 }, 800, (x) => x <= 500);

    assert.deepStrictEqual(goal, { x: 500, y: 0 });
    assert.strictEqual(findFleeGoal({ x: 100, y: 0 }, { x: 0, y: 0 }, 800, () => false), undefined);
  });

  test('a waypoint path starts at the labelled waypoint nearest and follows its links until one comes round again', () => {
    const waypoints: PathWaypoint[] = [
      { x: 0, y: 0, labels: ['River'], links: [1] },
      { x: 100, y: 0, labels: ['River'], links: [2] },
      { x: 200, y: 0, labels: [], links: [0] },
      { x: 90, y: 0, labels: ['Other'], links: [] },
    ];

    assert.deepStrictEqual(walkWaypointPath(waypoints, 'river', { x: 95, y: 5 }, drawsOf()), [
      { x: 100, y: 0 },
      { x: 200, y: 0 },
      { x: 0, y: 0 },
    ]);
    assert.deepStrictEqual(walkWaypointPath(waypoints, 'Nowhere', { x: 0, y: 0 }, drawsOf()), []);
  });

  test('a fork takes the link the draw picks', () => {
    const waypoints: PathWaypoint[] = [
      { x: 0, y: 0, labels: ['Fork'], links: [1, 2] },
      { x: 100, y: 0, labels: [], links: [] },
      { x: 0, y: 100, labels: [], links: [] },
    ];

    assert.deepStrictEqual(walkWaypointPath(waypoints, 'Fork', { x: 0, y: 0 }, drawsOf(1)).at(-1), { x: 0, y: 100 });
    assert.deepStrictEqual(walkWaypointPath(waypoints, 'Fork', { x: 0, y: 0 }, drawsOf(0)).at(-1), { x: 100, y: 0 });
  });

  test('a team member keeps its offset from the middle, shortened to the longest the game keeps', () => {
    assert.deepStrictEqual(getTeamOffset({ x: 30, y: 40 }, { x: 0, y: 0 }), { x: 30, y: 40 });

    const far = getTeamOffset({ x: 300, y: 400 }, { x: 0, y: 0 });

    assert.ok(Math.abs(Math.hypot(far.x, far.y) - TEAM_OFFSET_MAX) < 1e-9);
  });
});
