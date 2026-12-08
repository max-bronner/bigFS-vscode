import * as assert from 'assert';
import { PAINTED_BIT } from '../../formats/map/mapTerrain';
import { getPlaneWrite, isModeAvailable, paintFlammability, paintPlanes, recomputeCliffPlane } from '../../webview/map/brush/passabilityPaint';
import type { BrushFootprint } from '../../webview/map/brush/brushCore';
import { DEFAULT_BUILD_RULES, markUnbuildable, markWaterCells } from '../../game/terrain/buildableGround';
import type { BuildableGround } from '../../game/terrain/buildableGround';
import { CLIFF, readGround } from '../../formats/map/mapGround';

const block = (x: number, y: number, width: number, height: number): BrushFootprint => ({
  rect: { x, y, width, height },
  weights: new Float32Array(width * height).fill(1),
});

const SCALE = 10 / 256;

const flatGround = (size: number, extra: Partial<BuildableGround> = {}): BuildableGround => ({
  width: size,
  height: size,
  border: 0,
  samples: new Uint16Array(size * size).fill(2560),
  verticalScale: SCALE,
  flags: new Uint8Array(size * size),
  water: undefined,
  playable: [0, 0, (size - 1) * 10, (size - 1) * 10],
  ...extra,
});

const NO_EDGE = { ...DEFAULT_BUILD_RULES, minDistFromEdge: 0 };

suite('Map passability paint', () => {
  test('each mode writes its own planes, Passable clearing impassable and setting extra passable', () => {
    assert.deepStrictEqual(getPlaneWrite('impassable', false, 6), { mask: 0b10001, bits: 0b00001 });
    assert.deepStrictEqual(getPlaneWrite('impassable', true, 6), { mask: 0b00001, bits: 0 });
    assert.deepStrictEqual(getPlaneWrite('passable', false, 6), { mask: 0b10001, bits: 0b10000 });
    assert.deepStrictEqual(getPlaneWrite('passable', true, 6), { mask: 0b10000, bits: 0 });
    assert.deepStrictEqual(getPlaneWrite('impassableToPlayers', false, 6), { mask: 0b00010, bits: 0b00010 });
    assert.deepStrictEqual(getPlaneWrite('narrowPassage', false, 6), { mask: 0b00100, bits: 0b00100 });
    assert.deepStrictEqual(getPlaneWrite('notTaintable', true, 6), { mask: 0b01000, bits: 0 });
    assert.strictEqual(getPlaneWrite('flammability', false, 6), undefined);
  });

  test('a version without extra passable paints Passable as a cleared impassable plane, and lacks the later planes', () => {
    assert.deepStrictEqual(getPlaneWrite('passable', false, 4), { mask: 0b00001, bits: 0 });
    assert.deepStrictEqual(getPlaneWrite('impassable', false, 4), { mask: 0b00001, bits: 0b00001 });
    assert.strictEqual(getPlaneWrite('passable', true, 4), undefined);
    assert.ok(!isModeAvailable('narrowPassage', 1, false));
    assert.ok(!isModeAvailable('flammability', 5, false));
    assert.ok(isModeAvailable('flammability', 5, true));
    assert.ok(isModeAvailable('notTaintable', 4, false));
  });

  test('painting the impassable plane marks the cells painted, as the editor store does, and keeps the other planes', () => {
    const flags = new Uint8Array(9).fill(0b10110);

    paintPlanes(flags, 3, block(0, 0, 2, 1), getPlaneWrite('impassable', false, 6)!);
    assert.strictEqual(flags[0], 0b00111 | PAINTED_BIT);
    assert.strictEqual(flags[2], 0b10110);

    paintPlanes(flags, 3, block(2, 0, 1, 1), getPlaneWrite('narrowPassage', true, 6)!);
    assert.strictEqual(flags[2], 0b10010);

    const flammability = new Uint8Array(9);

    paintFlammability(flammability, 3, block(1, 1, 2, 2), 2);
    assert.deepStrictEqual([...flammability], [0, 0, 0, 0, 2, 2, 0, 2, 2]);
  });

  test("the page's cliff recompute matches the editor store's at 9.79 and 9.81, and keeps a painted cell", () => {
    const width = 4;
    const height = 3;
    const before = new Uint16Array(width * height).fill(1000);
    const after = before.slice();

    after[1 * width + 1] = 1000 + Math.round(9.81 / SCALE) + 1;

    const flags = new Uint8Array(width * height);

    flags[0] = PAINTED_BIT;
    recomputeCliffPlane(before, flags.slice(), after, flags, width, height, { x: 1, y: 1, width: 1, height: 1 }, SCALE);
    assert.deepStrictEqual([...flags].map((value) => value & 1), [0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0]);

    const low = before.slice();

    low[1 * width + 1] = 1000 + Math.floor(9.79 / SCALE);

    const unchanged = new Uint8Array(width * height);

    recomputeCliffPlane(before, unchanged.slice(), low, unchanged, width, height, { x: 1, y: 1, width: 1, height: 1 }, SCALE);
    assert.ok(unchanged.every((value) => value === 0));
  });

  test('flat open ground is buildable; ground within the edge distance is not', () => {
    const ground = flatGround(20);
    const out = new Uint8Array(400);

    markUnbuildable(ground, DEFAULT_BUILD_RULES, out);
    assert.strictEqual(out[10 * 20 + 10], 0);
    assert.strictEqual(out[10 * 20 + 4], 1);
    assert.strictEqual(out[10 * 20 + 5], 0);
    assert.strictEqual(out[10 * 20 + 14], 1);
    assert.strictEqual(out[10 * 20 + 19], 1);
  });

  test('a footprint whose heights span more than the variation allowed is unbuildable', () => {
    const samples = new Uint16Array(400).fill(2560);

    for (let y = 0; y < 20; y++) {
      for (let x = 10; x < 20; x++) {
        samples[y * 20 + x] = 2560 + Math.round(11 / SCALE);
      }
    }

    const out = new Uint8Array(400);

    markUnbuildable(flatGround(20, { samples }), NO_EDGE, out);
    assert.strictEqual(out[8 * 20 + 9], 1);
    assert.strictEqual(out[8 * 20 + 4], 0);
    assert.strictEqual(out[8 * 20 + 14], 0);

    const gentle = new Uint8Array(400);

    markUnbuildable(flatGround(20, { samples }), { ...NO_EDGE, allowedHeightVariation: 12 }, gentle);
    assert.strictEqual(gentle[8 * 20 + 9], 0);
  });

  test('a cliff and the ring the game grows round it are unbuildable, unless painted extra passable', () => {
    const flags = new Uint8Array(400);

    flags[10 * 20 + 10] = 1;

    const out = new Uint8Array(400);

    markUnbuildable(flatGround(20, { flags }), NO_EDGE, out);
    assert.strictEqual(out[10 * 20 + 7], 1);
    assert.strictEqual(out[10 * 20 + 6], 0);

    const extra = flags.slice();

    extra[10 * 20 + 10] = 0b10001;

    const cleared = new Uint8Array(400);

    markUnbuildable(flatGround(20, { flags: extra }), NO_EDGE, cleared);
    for (let y = 2; y <= 16; y++) {
      for (let x = 2; x <= 16; x++) {
        assert.strictEqual(cleared[y * 20 + x], 0, `cell ${x}, ${y}`);
      }
    }
  });

  test('ground under a lake is unbuildable', () => {
    const ground = flatGround(20);
    const water = new Uint8Array(400);

    markWaterCells(ground, [{ height: 101, points: [[50, 50], [90, 50], [90, 90], [50, 90]] }], water);
    assert.strictEqual(water[7 * 20 + 7], 1);
    assert.strictEqual(water[3 * 20 + 3], 0);
    markWaterCells(ground, [{ height: 99, points: [[50, 50], [90, 50], [90, 90], [50, 90]] }], water);
    assert.strictEqual(water[7 * 20 + 7], 0);

    markWaterCells(ground, [{ height: 101, points: [[50, 50], [90, 50], [90, 90], [50, 90]] }], water);

    const out = new Uint8Array(400);

    markUnbuildable({ ...ground, water }, NO_EDGE, out);
    assert.strictEqual(out[7 * 20 + 7], 1);
    assert.strictEqual(out[2 * 20 + 2], 0);
  });

  test('the map check reads cliffs from the stored impassable plane when it has one, painted cells included', () => {
    const heights = { width: 10, height: 10, border: 0, boundaries: [], samples: new Array<number>(100).fill(100), verticalScale: 1 };
    const planes = new Uint8Array(100);

    planes[5 * 10 + 5] = 1;
    planes[5 * 10 + 6] = 0b10000;

    const painted = readGround({ ...heights, planes });
    const ruled = readGround(heights);

    assert.strictEqual(painted.flags[5 * 9 + 5] & CLIFF, CLIFF);
    assert.strictEqual(painted.flags[4 * 9 + 4] & CLIFF, CLIFF);
    assert.strictEqual(painted.flags[5 * 9 + 6] & CLIFF, 0);
    assert.strictEqual(painted.flags[2 * 9 + 2] & CLIFF, 0);
    assert.ok(ruled.flags.every((value) => (value & CLIFF) === 0));

    const steep = { ...heights, samples: heights.samples.map((value, at) => (at === 22 ? 200 : value)) };

    assert.strictEqual(readGround(steep).flags[2 * 9 + 2] & CLIFF, CLIFF);
    assert.strictEqual(readGround({ ...steep, planes: new Uint8Array(100) }).flags[2 * 9 + 2] & CLIFF, 0);
  });
});

