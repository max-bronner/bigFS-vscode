import * as assert from 'assert';
import { sendTerrainAssets } from '../../features/map/terrainAssets';
import { parseMap, writeMap } from '../../formats/map/mapFile';
import type { MapStandingWave } from '../../formats/map/mapWater';
import {
  SHORE_WAVE_VERTEX_FLOATS,
  buildShoreWaves,
  getShoreWaveMotion,
  getShoreWaveQuad,
  getShoreWaveUniforms,
  type ShoreWaveMotion,
  type WaveWater,
} from '../../game/terrain/shoreWaves';
import type { TerrainAssetMessage } from '../../webview/map/protocol';
import { COMMON_WAVE_SETTINGS, buildTerrainMap, buildWavePayload } from './mapSynth';

const COMMON_SETTINGS = {
  finalWidth: 28,
  finalHeight: 18,
  initialWidthFraction: 50,
  initialHeightFraction: 100,
  initialVelocity: 5,
  timeToFade: 2000,
  timeToCompress: 1000,
  timeOffsetSecondWave: 3000,
  distanceFromShore: 40,
};

const makeWave = (points: [number, number][], settings = {}): MapStandingWave => ({
  id: 1,
  name: 'New Wave Area',
  layerName: '',
  uvScrollSpeed: 0,
  additiveBlend: false,
  reserved: 0,
  points,
  settings: { ...COMMON_SETTINGS, ...settings },
  waveTexture: 'wave256.tga',
  pcaWave: 1,
});

const SEA: WaveWater = { points: [[0, 0], [600, 0], [600, 300], [0, 300]], height: 50 };

const rising = (x: number, y: number) => y * 0.2;

const near = (actual: number, expected: number, message?: string) =>
  assert.ok(Math.abs(actual - expected) < 1e-6, `${message ?? ''} ${actual} is not ${expected}`);

const listWaves = (vertices: Float32Array) =>
  Array.from({ length: vertices.length / (SHORE_WAVE_VERTEX_FLOATS * 4) }, (_, wave) => {
    const at = wave * SHORE_WAVE_VERTEX_FLOATS * 4;

    return { start: [vertices[at], vertices[at + 1]], direction: [vertices[at + 2], vertices[at + 3]], delay: vertices[at + 6] };
  });

suite('Shore waves', () => {
  suite('StandingWaveAreas', () => {
    test('version 2 reads the shoreline, the nine settings in order, the texture and the PCA word; the map writes back unchanged', () => {
      const settings = [100, 42, 60, 77, 37, 1528, 2018, 2500, 90];
      const payload = buildWavePayload([{ name: 'Beach', points: [[10, 20], [30, 40]], settings, waveTexture: 'WtrWave_01.tga', pcaWave: 0 }], 2);
      const bytes = buildTerrainMap(2, 2, [], [{ name: 'StandingWaveAreas', version: 2, payload }]);
      const map = parseMap(bytes);
      const [wave] = map.waves ?? [];

      assert.deepStrictEqual(map.problems, []);
      assert.deepStrictEqual(wave.points, [[10, 20], [30, 40]]);
      assert.deepStrictEqual(Object.values(wave.settings), settings);
      assert.deepStrictEqual(wave.settings, {
        finalWidth: 100,
        finalHeight: 42,
        initialWidthFraction: 60,
        initialHeightFraction: 77,
        initialVelocity: 37,
        timeToFade: 1528,
        timeToCompress: 2018,
        timeOffsetSecondWave: 2500,
        distanceFromShore: 90,
      });
      assert.strictEqual(wave.waveTexture, 'WtrWave_01.tga');
      assert.strictEqual(wave.pcaWave, 0);
      assert.deepStrictEqual(writeMap(map), bytes);
    });

    test('version 1 has no PCA word and reads to its last byte', () => {
      const payload = buildWavePayload([{ name: 'Beach', points: [[1, 2]] }], 1);
      const map = parseMap(buildTerrainMap(2, 2, [], [{ name: 'StandingWaveAreas', version: 1, payload }]));

      assert.deepStrictEqual(map.problems, []);
      assert.strictEqual(map.waves?.[0].pcaWave, undefined);
      assert.deepStrictEqual(Object.values(map.waves?.[0].settings ?? {}), COMMON_WAVE_SETTINGS);
    });
  });

  suite('motion', () => {
    test('the common record comes in for 1.1 s, brakes for 1.8 s and slides back for 1.8 s', () => {
      const motion = getShoreWaveMotion(COMMON_SETTINGS)!;

      near(motion.velocity, 0.02);
      near(motion.timeToReach, 1100);
      near(motion.timeToStop, 1800);
      near(motion.total, 4700);
      near(motion.initialWidth, 14);
      near(motion.initialHeight, 14);
    });

    test('a record that moves nowhere gives no motion, and hostile values are clamped', () => {
      assert.strictEqual(getShoreWaveMotion({ ...COMMON_SETTINGS, initialVelocity: 0 }), undefined);
      assert.strictEqual(getShoreWaveMotion({ ...COMMON_SETTINGS, finalHeight: 0 }), undefined);
      assert.strictEqual(getShoreWaveMotion({ ...COMMON_SETTINGS, distanceFromShore: Number.NaN }), undefined);

      const huge = getShoreWaveMotion({ ...COMMON_SETTINGS, finalWidth: 0xffffffff, timeToFade: 0 })!;

      assert.strictEqual(huge.finalWidth, 4096);
      assert.strictEqual(huge.timeToFade, 1);
      assert.ok(Number.isFinite(huge.total));
    });

    test('a wave starts unseen at sea, reaches the authored line as it stops, then slides back fading', () => {
      const motion = getShoreWaveMotion(COMMON_SETTINGS)!;
      const start: [number, number] = [100, 260];
      const north: [number, number] = [0, 1];
      const frontY = (ms: number) => getShoreWaveQuad(motion, start, north, 0, ms).corners[2][1];
      const alpha = (ms: number) => getShoreWaveQuad(motion, start, north, 0, ms).alpha;
      const spawn = getShoreWaveQuad(motion, start, north, 0, 0);

      near(frontY(0), 260);
      near(alpha(0), 0);
      near(spawn.corners[3][0] - spawn.corners[2][0], 14);
      near(spawn.corners[2][0], 93);
      near(spawn.corners[0][1], 260 - 14);
      near(frontY(motion.timeToReach), 260 + 22);
      near(alpha(motion.timeToReach), 1);
      near(frontY(motion.timeToReach + motion.timeToStop), 300, 'stopped at');
      assert.ok(frontY(motion.timeToReach + motion.timeToStop + 500) < 300, 'slides back');
      near(alpha(motion.timeToReach + motion.timeToStop + 1000), 0.5);
      near(frontY(motion.total + 300), frontY(300));
      near(getShoreWaveQuad(motion, start, north, 3000, 0).corners[2][1], frontY(3000));
    });

    test('the uniforms fold the clock into one cycle, so a long session keeps its precision', () => {
      const motion: ShoreWaveMotion = getShoreWaveMotion(COMMON_SETTINGS)!;
      const rows = getShoreWaveUniforms(motion, 3600 + 0.5);

      assert.strictEqual(rows.length, 12);
      near(rows[11], (3600500 % 4700), 'milliseconds');
      near(rows[10], 4700);
      assert.strictEqual(getShoreWaveUniforms(motion, Number.NaN)[11], 0);
    });
  });

  suite('geometry', () => {
    test('waves stand along the line three quarters of their width apart, travel toward the land and start out at sea', () => {
      const { areas, skips } = buildShoreWaves([makeWave([[100, 300], [500, 300]])], [SEA], rising);
      const [area] = areas;
      const waves = listWaves(area.vertices);

      assert.deepStrictEqual(skips, []);
      assert.strictEqual(area.count, 38);
      assert.strictEqual(waves.length, 38);
      assert.strictEqual(area.indices.length, 38 * 6);
      near(area.height, 51.5);
      for (const { start, direction } of waves) {
        assert.deepStrictEqual(direction.map((value) => Math.round(value) + 0), [0, 1]);
        near(start[1], 260);
      }
      assert.deepStrictEqual(waves.slice(0, 2).map(({ delay }) => delay), [0, 3000]);
      assert.ok(area.box[1] <= 260 - 14 && area.box[4] >= 300);
    });

    test('the ground decides the land side: falling to the north sends the waves south', () => {
      const [area] = buildShoreWaves([makeWave([[100, 300], [500, 300]])], [SEA], (x, y) => -y).areas;

      for (const { start, direction } of listWaves(area.vertices)) {
        assert.deepStrictEqual(direction.map((value) => Math.round(value) + 0), [0, -1]);
        near(start[1], 340);
      }
    });

    test('on flat ground the water outline decides: land lies outside it', () => {
      const [area] = buildShoreWaves([makeWave([[500, 300], [100, 300]])], [SEA], () => 0).areas;

      assert.deepStrictEqual(listWaves(area.vertices)[0].direction.map((value) => Math.round(value) + 0), [0, 1]);
    });

    test('a lone point takes its shore from the nearest water outline', () => {
      const [area] = buildShoreWaves([makeWave([[300, 290]])], [SEA], rising).areas;
      const waves = listWaves(area.vertices);

      assert.strictEqual(area.count, 2);
      assert.deepStrictEqual(waves[0].direction.map((value) => Math.round(value) + 0), [0, 1]);
      near(waves[0].start[0], 300);
    });

    test('an area without points is left out silently; one without water or speed says why', () => {
      const { areas, skips } = buildShoreWaves(
        [
          makeWave([]),
          makeWave([[0, 0], [100, 0]], { initialVelocity: 0 }),
          makeWave([[0, 0], [Number.NaN, 0]]),
          makeWave([[5, 5], [5.5, 5]]),
        ],
        [SEA],
        rising,
      );

      assert.strictEqual(areas.length, 0);
      assert.deepStrictEqual(skips.map((skip) => skip.replace(/^New Wave Area 1: /, '')), [
        'its waves have no speed, size or distance',
        'a point is not finite',
        'its line has no length',
      ]);
      assert.match(buildShoreWaves([makeWave([[0, 0], [100, 0]])], [], rising).skips[0], /no standing water/);
      assert.match(buildShoreWaves([makeWave([[0, 0]])], [], rising).skips[0], /one point/);
    });

    test('a line longer than any shipped one stops at the cap, its vertices still in 16-bit indices', () => {
      const zigzag = Array.from({ length: 12 }, (_, index): [number, number] => [index % 2 ? 1e5 : 0, 300]);
      const [area] = buildShoreWaves([makeWave(zigzag, { finalWidth: 1 })], [SEA], rising).areas;

      assert.strictEqual(area.count, 4096);
      assert.ok(area.vertices.length / SHORE_WAVE_VERTEX_FLOATS <= 65536);
      assert.ok(Math.max(...area.indices) < 65536);
    });
  });

  test('the 3D view is sent the wave textures of every shoreline with points', async () => {
    const payload = buildWavePayload(
      [
        { name: 'Beach', points: [[1, 2], [3, 4]], waveTexture: 'WaveA.tga' },
        { name: 'Abandoned', points: [], waveTexture: 'WaveB.tga' },
      ],
      2,
    );
    const map = parseMap(buildTerrainMap(2, 2, [], [{ name: 'StandingWaveAreas', version: 2, payload }]));
    const sent: unknown[] = [];

    await sendTerrainAssets(map, { readTerrainBlock: async () => undefined, readFile: async () => undefined }, (message) => sent.push(message));

    const names = sent
      .filter((message): message is TerrainAssetMessage => (message as { kind: string }).kind === 'terrainAsset')
      .map(({ name }) => name);

    assert.ok(names.includes('wavea.tga'), names.join());
    assert.ok(!names.includes('waveb.tga'));
  });
});
