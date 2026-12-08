import * as assert from 'assert';
import { countFarmSpots, findFarmSpots } from '../../formats/map/mapCheck';
import { readGround, type GroundHeights } from '../../formats/map/mapGround';
import {
  DEFAULT_BASE_SETUP,
  checkBaseSetup,
  formatPlayableSize,
  planSetupStarts,
  readBaseSetup,
  toGeneratorBase,
} from '../../game/mapgen/baseSetup';
import { findFarmRoom } from '../../game/mapdebug/findFarmRoom';

const flat = (size: number): GroundHeights => ({
  width: size,
  height: size,
  border: 0,
  boundaries: [[size - 1, size - 1]],
  samples: new Array<number>(size * size).fill(100),
  verticalScale: 1,
});

const RULE = { minEdgeDistance: 30, heightVariation: 10, castleRadius: 140, farmRadius: 300, claimCellSize: 20 };

suite('Map base setup', () => {
  test('a stored or sent setup reads each bad value as the fallback and keeps a size for the check to judge', () => {
    assert.deepStrictEqual(readBaseSetup(undefined), DEFAULT_BASE_SETUP);
    assert.deepStrictEqual(readBaseSetup({ width: 'x', players: 12, layout: 'spiral', game: 'bfme1', hasPreview: 'yes', baseHeight: -5 }), DEFAULT_BASE_SETUP);

    const read = readBaseSetup({ width: 720, length: 500, border: 90, players: 2, layout: 'lines', teams: 'pairs', weather: 1, game: 'bfme2', hasPreview: false, baseTexture: ' GrassDry ' });

    assert.deepStrictEqual(read, { width: 720, length: 500, border: 90, players: 2, layout: 'lines', weather: 1, game: 'bfme2', hasPreview: false, baseTexture: 'GrassDry', baseHeight: DEFAULT_BASE_SETUP.baseHeight });
  });

  test('the size check warns above 600 a side or a border above 80, saying the game may have trouble, and refuses only above 1500 (key test)', () => {
    assert.deepStrictEqual(checkBaseSetup(DEFAULT_BASE_SETUP), { warnings: [] });
    assert.match(checkBaseSetup({ ...DEFAULT_BASE_SETUP, width: 650 }).warnings.join(), /over the 600 a side WorldBuilder makes: the game may/);
    assert.deepStrictEqual(checkBaseSetup({ ...DEFAULT_BASE_SETUP, width: 1000, length: 800 }).refusal, undefined);
    assert.strictEqual(checkBaseSetup({ ...DEFAULT_BASE_SETUP, width: 1500, length: 1500 }).warnings.length, 1);
    assert.strictEqual(checkBaseSetup({ ...DEFAULT_BASE_SETUP, border: 81 }).warnings.length, 1);
    assert.match(checkBaseSetup({ ...DEFAULT_BASE_SETUP, length: 1501 }).refusal ?? '', /1500 a side .*memory/);
    assert.match(checkBaseSetup({ ...DEFAULT_BASE_SETUP, width: 100, border: 40 }).refusal ?? '', /40 playable/);
  });

  test('the playable size reads out cells and world units', () => {
    assert.strictEqual(formatPlayableSize(DEFAULT_BASE_SETUP), '390 × 390 cells · 3,900 × 3,900 units');
    assert.strictEqual(formatPlayableSize({ width: 600, length: 300, border: 20 }), '560 × 260 cells · 5,600 × 2,600 units');
  });

  test("a blank map's starts follow the layout, one per player, numbered round the map", () => {
    const ring = planSetupStarts({ ...DEFAULT_BASE_SETUP, players: 4 });
    const lines = planSetupStarts({ ...DEFAULT_BASE_SETUP, players: 4, layout: 'lines' });

    assert.deepStrictEqual(ring.map((start) => start.name), ['Player_1_Start', 'Player_2_Start', 'Player_3_Start', 'Player_4_Start']);
    assert.strictEqual(lines.length, 4);
    assert.notDeepStrictEqual(lines.map(({ x, y }) => [x, y]), ring.map(({ x, y }) => [x, y]));
    assert.ok([...ring, ...lines].every(({ x, y }) => x > 0 && y > 0 && x < 3900 && y < 3900));
    assert.deepStrictEqual(planSetupStarts({ ...DEFAULT_BASE_SETUP, players: 0 }), []);
  });

  test('the setup gives the generator its size, players, weather and the symmetry its layout suits', () => {
    const setup = { ...DEFAULT_BASE_SETUP, width: 500, length: 400, players: 6, layout: 'lines' as const, weather: 1 };

    assert.deepStrictEqual(toGeneratorBase(setup), { width: 500, height: 400, border: 30, players: 6, layout: 'lines', symmetry: 'mirror', weather: 1 });
    assert.strictEqual(toGeneratorBase({ ...setup, layout: 'corners' }).symmetry, 'rotational');
  });
});

suite('Map farm spots', () => {
  test('a flat map holds farm spots on both sides, each in the area of its nearer start, none in a castle', () => {
    const ground = readGround(flat(301));
    const starts = [
      { x: 700, y: 1500 },
      { x: 2300, y: 1500 },
    ];
    const spots = findFarmSpots(starts, ground, RULE, RULE.castleRadius, RULE.farmRadius, RULE.claimCellSize);
    const counts = countFarmSpots(spots, starts.length);

    assert.ok(counts[0] >= 4, `${counts}`);
    assert.strictEqual(counts[0], counts[1]);
    assert.ok(spots.every((spot) => starts.every((start) => (spot.x - start.x) ** 2 + (spot.y - start.y) ** 2 >= RULE.castleRadius ** 2)));
    assert.ok(spots.every((spot) => (spot.owner === 0) === spot.x < 1500));
  });

  test('a map without starts packs its spots with no owner, and none without a farm radius', () => {
    const ground = readGround(flat(101));
    const spots = findFarmSpots([], ground, RULE, RULE.castleRadius, RULE.farmRadius, RULE.claimCellSize);

    assert.ok(spots.length > 0 && spots.every((spot) => spot.owner === -1));
    assert.deepStrictEqual(findFarmSpots([], ground, RULE, RULE.castleRadius, 0, RULE.claimCellSize), []);
  });

  test('the debug check lists the total and each start, and draws a point per spot', () => {
    const ground = readGround(flat(301));
    const starts = [
      { name: 'Player_1_Start', x: 700, y: 1500 },
      { name: 'Player_2_Start', x: 2300, y: 1500 },
    ];
    const result = findFarmRoom(ground, starts, RULE);

    assert.strictEqual(result.findings.length, 3);
    assert.match(result.findings[0].message, /^\d+ farm spots on the map \(radius 300\)$/);
    assert.match(result.findings[1].message, /^Player_1_Start: \d+ farm spots in its area$/);
    assert.strictEqual(result.points?.length, Number(/^(\d+)/.exec(result.findings[0].message)![1]));
    assert.deepStrictEqual(findFarmRoom(ground, starts, { ...RULE, farmRadius: 0 }).findings, []);
  });
});
