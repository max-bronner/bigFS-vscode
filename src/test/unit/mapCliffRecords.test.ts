import * as assert from 'assert';
import type { MapCliffRecord, MapTextureClass } from '../../formats/map/mapBlendTiles';
import { buildNewMapBody, DEFAULT_BASE_HEIGHT } from '../../formats/map/mapBuilder';
import { readCliffRecords, replaceCliffRecords } from '../../formats/map/mapCliffRecords';
import { parseMap, parseMapBody, writeMap } from '../../formats/map/mapFile';
import { applyTerrainPatch, readTerrainField } from '../../formats/map/mapTerrain';
import { getMapTerrain, withTerrain } from '../../formats/map/mapTerrainEdit';
import { addTextureClass } from '../../formats/map/mapTextureClasses';
import { buildCliffRecords, CLIFF_RECORD_RANGE, type BuiltCliffRecords } from '../../game/terrain/cliffRecords';

const CLIFF: MapTextureClass = { firstTile: 0, tileCount: 16, width: 4, name: 'CliffA' };
const ROCK: MapTextureClass = { firstTile: 16, tileCount: 16, width: 4, name: 'RockB' };

const STEP = 0.15625;

const build = (
  width: number,
  height: number,
  heightAt: (x: number, y: number) => number,
  classAt: (x: number, y: number) => number | undefined = () => 0,
): BuiltCliffRecords =>
  buildCliffRecords({
    width,
    height,
    heights: Array.from({ length: width * height }, (_, at) => heightAt(at % width, Math.floor(at / width))),
    classes: [CLIFF, ROCK],
    getCliffClass: classAt,
  });

const recordAt = (built: BuiltCliffRecords, width: number, x: number, y: number): MapCliffRecord => {
  const index = built.cliffs[y * width + x];

  assert.ok(index > 0, `cell ${x}, ${y} has no record`);
  return built.records[index - 1];
};

const readOffsets = (record: MapCliffRecord) => ({
  u: [1, 2, 3].map((slot) => record.uvs[slot * 2] - record.uvs[0]),
  v: [1, 2, 3].map((slot) => record.uvs[slot * 2 + 1] - record.uvs[1]),
});

const assertNear = (actual: number[], expected: number[], what: string) =>
  assert.ok(
    actual.every((value, at) => Math.abs(value - expected[at]) < 1e-4),
    `${what}: ${actual.map((value) => value.toFixed(5)).join(', ')} against ${expected.join(', ')}`,
  );

const buildBody = () =>
  buildNewMapBody({
    width: 50,
    height: 50,
    border: 2,
    baseTexture: { name: 'GrassTest01', width: 4 },
    baseHeight: DEFAULT_BASE_HEIGHT,
    players: 0,
    weather: 0,
    mapName: 'Map:Test',
    factions: [],
    factionSides: new Map(),
  });

const offWhole = (value: number) => Math.abs(value - Math.round(value));

suite('Map cliff records', () => {
  test('a face rising north runs u east a step a cell and v down a step a cell width of rise', () => {
    const built = build(6, 6, (_, y) => y * 512);

    assert.strictEqual(built.records.length, 25);
    for (const [x, y] of [[0, 0], [2, 3], [4, 4]]) {
      const { u, v } = readOffsets(recordAt(built, 6, x, y));

      assertNear(u, [STEP, STEP, 0], `u of ${x}, ${y}`);
      assertNear(v, [0, -2 * STEP, -2 * STEP], `v of ${x}, ${y}`);
    }
  });

  test('u runs along the contour a quarter turn clockwise from uphill, as every shipped record does', () => {
    const east = readOffsets(recordAt(build(4, 4, (x) => x * 512), 4, 1, 1));
    const corner = readOffsets(recordAt(build(2, 2, (x, y) => (x && y ? 640 : 0)), 2, 0, 0));
    const diagonal = STEP / Math.SQRT2;

    assertNear(east.u, [0, -STEP, -STEP], 'u uphill east');
    assertNear(corner.u, [diagonal, 0, -diagonal], 'u of a raised corner');
    assertNear(corner.v, [-diagonal, -diagonal - 640 * (STEP / 256), -diagonal], 'v of a raised corner');
  });

  test('cells sharing corners share their coordinates, so the texture runs on across the face', () => {
    const width = 8;
    const built = build(width, 6, (x, y) => y * 400 + Math.max(0, x - 3) * 300);

    for (let y = 0; y < 5; y++) {
      for (let x = 0; x < width - 2; x++) {
        const here = recordAt(built, width, x, y).uvs;
        const east = recordAt(built, width, x + 1, y).uvs;
        const north = y < 4 ? recordAt(built, width, x, y + 1).uvs : undefined;

        for (const [mine, theirs] of [[1, 0], [2, 3]]) {
          assert.ok(offWhole(here[mine * 2] - east[theirs * 2]) < 1e-4 && offWhole(here[mine * 2 + 1] - east[theirs * 2 + 1]) < 1e-4, `east seam at ${x}, ${y}`);
        }
        for (const [mine, theirs] of north ? [[3, 0], [2, 1]] : []) {
          assert.ok(offWhole(here[mine * 2] - north![theirs * 2]) < 1e-4 && offWhole(here[mine * 2 + 1] - north![theirs * 2 + 1]) < 1e-4, `north seam at ${x}, ${y}`);
        }
      }
    }
  });

  test('only steep cells offered a class take a record, the flip names the flatter diagonal and the tile its class', () => {
    const gentle = build(3, 3, (_, y) => y * (CLIFF_RECORD_RANGE - 1));
    const offered = build(4, 3, (_, y) => y * 512, (x) => (x < 2 ? 0 : undefined));
    const lopsided = recordAt(build(2, 2, (x, y) => (x === 1 && y === 0 ? 300 : 0)), 2, 0, 0);
    const level = recordAt(build(2, 2, (_, y) => y * 512), 2, 0, 0);

    assert.strictEqual(gentle.records.length, 0);
    assert.deepStrictEqual([...offered.cliffs.subarray(0, 4)].map(Boolean), [true, true, false, false]);
    assert.strictEqual(lopsided.flip, 0);
    assert.strictEqual(level.flip, 1);
    assert.strictEqual(level.tile, CLIFF.firstTile << 2);
    assert.strictEqual(level.unknown, 0);
  });

  test('with a sheer range, a sheer face takes records and so do the steep cells beside it, but no further', () => {
    const rows = [0, 200, 1000, 1200, 1400];
    const built = buildCliffRecords({
      width: 3,
      height: 5,
      heights: rows.flatMap((sample) => [sample, sample, sample]),
      classes: [CLIFF],
      getCliffClass: () => 0,
      minRange: 768,
    });

    assert.deepStrictEqual(
      [0, 1, 2, 3].map((y) => built.cliffs[y * 3] > 0),
      [true, true, true, false],
    );
  });

  test("the class most cliff cells take comes first, as record 0's class is the map's one cliff texture", () => {
    const built = build(8, 3, (_, y) => y * 512, (x) => (x < 2 ? 1 : x > 2 ? 0 : undefined));

    assert.strictEqual(built.records[0].tile >> 2, CLIFF.firstTile);
    assert.strictEqual(built.records.filter((record) => record.tile >> 2 === ROCK.firstTile).length, 4);
    assert.strictEqual(built.records.at(-1)!.tile >> 2, ROCK.firstTile);
  });

  test('a terrain patch replaces the cliff records and a save writes them with the cells naming them', () => {
    const body = buildBody();
    const terrain = addTextureClass(getMapTerrain(parseMapBody(body, 'ear')), 'CliffA', 4);
    const records: MapCliffRecord[] = [
      { tile: 16 << 2, uvs: [0.5, 0.25, 0.65625, 0.25, 0.65625, -0.0625, 0.5, -0.0625], flip: 1, unknown: 0 },
      { tile: 16 << 2, uvs: [0.65625, 0.25, 0.8125, 0.25, 0.8125, -0.0625, 0.65625, -0.0625], flip: 0, unknown: 1 },
    ];
    const rect = { x: 3, y: 4, width: 2, height: 1 };
    const patched = applyTerrainPatch(terrain, { rect, cliffs: [1, 2], cliffRecords: records });
    const saved = parseMap(writeMap(withTerrain(parseMapBody(body, 'ear'), patched)));

    assert.deepStrictEqual(saved.problems, []);
    assert.deepStrictEqual(saved.blendTiles!.cliffRecords, records);
    assert.deepStrictEqual([saved.blendTiles!.cliffs[4 * 50 + 3], saved.blendTiles!.cliffs[4 * 50 + 4]], [1, 2]);
    assert.deepStrictEqual(saved.blendTiles!.textureClasses.map((each) => each.name), ['GrassTest01', 'CliffA']);
    assert.deepStrictEqual(readCliffRecords(patched.blend!.tail), records);
    assert.strictEqual(readTerrainField(patched, 'cliffs')![4 * 50 + 3], 1);
    assert.throws(() => applyTerrainPatch(terrain, { rect, cliffs: [1, 3], cliffRecords: records }), /cliff record 3, the map holds 2/);
    assert.throws(() => applyTerrainPatch(terrain, { rect, cliffs: [1, 1] }), /cliff record 1, the map holds 0/);
  });

  test('a cliff record must be one a cell can draw', () => {
    const tail = getMapTerrain(parseMapBody(buildBody(), 'ear')).blend!.tail;
    const good: MapCliffRecord = { tile: 0, uvs: [0, 0, 1, 0, 1, 1, 0, 1], flip: 0, unknown: 0 };

    assert.strictEqual(readCliffRecords(replaceCliffRecords(tail, [good, good])).length, 2);
    assert.deepStrictEqual(readCliffRecords(replaceCliffRecords(replaceCliffRecords(tail, [good, good]), [])), []);
    for (const bad of [
      { ...good, uvs: [0, 0, 1, 0, 1, 1, 0, Number.NaN] },
      { ...good, uvs: [0, 0, 1] },
      { ...good, tile: -1 },
      { ...good, flip: 256 },
      null,
    ]) {
      assert.throws(() => replaceCliffRecords(tail, [bad as MapCliffRecord]), /cliff record needs/);
    }
  });
});
