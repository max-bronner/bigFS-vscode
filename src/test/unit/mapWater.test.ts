import * as assert from 'assert';
import type * as vscode from 'vscode';
import { applyMapEdit, type MapEdit } from '../../formats/map/mapEdit';
import { findChunk, parseMap, writeMap, type MapFile } from '../../formats/map/mapFile';
import {
  readRivers,
  readStandingWater,
  readStandingWaves,
  writeRivers,
  writeStandingWater,
  writeStandingWaves,
  type MapRiver,
  type MapStandingWater,
  type MapStandingWave,
} from '../../formats/map/mapWater';
import { DEFAULT_LAKE, DEFAULT_RIVER, DEFAULT_WAVE, MAX_WATER_POINTS } from '../../formats/map/mapWaterEdit';
import type { SnapshotDocument } from '../../platform/webview/snapshotEditor';
import { buildRiverPayload, buildStandingWaterPayload, buildTerrainMap, buildWavePayload, COMMON_WAVE_SETTINGS } from './mapSynth';
import { requireWithVscode } from './requireWithVscode';

const { recordMapEdit } = requireWithVscode(
  {},
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  () => require('../../features/map/recordMapEdit') as typeof import('../../features/map/recordMapEdit'),
);

const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));

const LAKE: MapStandingWater = {
  id: 7,
  name: 'Mère',
  layerName: 'Layer A',
  uvScrollSpeed: 0.05999999865889549,
  additiveBlend: true,
  bumpTexture: 'Bump.tga',
  skyTexture: 'Sky.tga',
  points: [[1.5, 2.25], [100, 0], [50, -80.125]],
  height: 4000000000,
  fxShader: 'Shader.W3D',
  depthColors: 'Depth.tga',
};

const RIVER: MapRiver = {
  id: 3,
  name: 'Ford',
  layerName: '',
  uvScrollSpeed: Math.fround(0.03),
  additiveBlend: false,
  riverTexture: 'River.tga',
  noiseTexture: 'Noise.tga',
  alphaEdgeTexture: 'Edge.tga',
  sparkleTexture: 'Sparkle.tga',
  color: [12, 200, 255],
  reserved: 9,
  alpha: 0.5098039507865906,
  height: 80,
  minimumWaterLod: 'Medium',
  lines: [
    { a: [0, 0], b: [10, 0] },
    { a: [0, 20], b: [12.5, 21] },
  ],
};

const WAVE: MapStandingWave = {
  id: 2,
  name: 'Shore',
  layerName: '',
  uvScrollSpeed: Math.fround(0.06),
  additiveBlend: false,
  points: [[0, 0], [30, 5]],
  reserved: 5,
  settings: {
    finalWidth: 28,
    finalHeight: 18,
    initialWidthFraction: 50,
    initialHeightFraction: 100,
    initialVelocity: 5,
    timeToFade: 2000,
    timeToCompress: 1000,
    timeOffsetSecondWave: 3000,
    distanceFromShore: 40,
  },
  waveTexture: 'wave.tga',
  pcaWave: 1,
};

const buildWaterMap = (riverVersion = 2, waveVersion = 2) =>
  buildTerrainMap(3, 3, [], [
    {
      name: 'StandingWaterAreas',
      version: 2,
      payload: buildStandingWaterPayload([
        { name: 'Lake', height: 40, points: [[0, 0], [20, 0], [20, 20]], fxShader: 'Wtr_First.W3D', uvScrollSpeed: 0.25 },
        { name: 'Pond', height: 30, points: [[5, 5], [8, 5], [8, 8]] },
      ]),
    },
    { name: 'RiverAreas', version: riverVersion, payload: buildRiverPayload([{ name: 'River', height: 50, lines: [[[0, 0], [10, 0]], [[0, 10], [10, 10]]] }]) },
    { name: 'StandingWaveAreas', version: waveVersion, payload: buildWavePayload([{ name: 'Waves', points: [[0, 0], [10, 10]] }], waveVersion) },
    { name: 'PostEffectsChunk', version: 1, payload: Uint8Array.of(1, 2, 3, 4) },
  ]);

const payloadOf = (map: MapFile, name: string) => {
  const chunk = findChunk(map.chunks, name)!;

  return map.body.subarray(chunk.start, chunk.end);
};

const OTHERS = ['HeightMapData', 'PostEffectsChunk'];

suite('Map water writers', () => {
  test('each writer gives back the payload its reader read, at every shipped version', () => {
    const map = parseMap(buildWaterMap());

    for (const [riverVersion, waveVersion] of [[1, 1], [2, 2], [1, 2]]) {
      const read = parseMap(buildWaterMap(riverVersion, waveVersion));

      assert.ok(same(writeStandingWater(read.standingWater!), payloadOf(read, 'StandingWaterAreas')));
      assert.ok(same(writeRivers(read.rivers!), payloadOf(read, 'RiverAreas')));
      assert.ok(same(writeStandingWaves(read.waves!, waveVersion), payloadOf(read, 'StandingWaveAreas')));
    }
    assert.strictEqual(map.problems.length, 0);
  });

  test('every field survives a write and a read, the ones no shipped map sets too', () => {
    const lakes = writeStandingWater([LAKE]);
    const rivers = writeRivers([RIVER]);
    const waves = writeStandingWaves([WAVE], 2);

    assert.deepStrictEqual(readStandingWater(lakes, 0, lakes.length, 2), [LAKE]);
    assert.deepStrictEqual(readRivers(rivers, 0, rivers.length, 1), [RIVER]);
    assert.deepStrictEqual(readStandingWaves(waves, 0, waves.length, 2), [WAVE]);

    const first = writeStandingWaves([WAVE], 1);

    assert.strictEqual(first.length, waves.length - 4, 'version 1 has no PCA wave word');
    assert.deepStrictEqual(readStandingWaves(first, 0, first.length, 1), [{ ...WAVE, pcaWave: undefined }]);
  });

  test('a name the map cannot store is refused', () => {
    assert.throws(() => writeStandingWater([{ ...LAKE, name: 'Lake ☃' }]), /cannot be written/);
  });
});

suite('Map water edits', () => {
  const lakeAdd = (points: [number, number][], extra = {}): MapEdit => ({
    kind: 'waterAdd',
    target: 'lake',
    fields: { name: 'Lake 3', points, height: 55, ...extra },
  });

  test('an unedited save writes the bytes read', () => {
    const bytes = buildWaterMap();

    assert.ok(same(writeMap(parseMap(bytes)), bytes));
  });

  test('a new lake takes the first lake\'s look, the next id and the points and height given; other chunks keep their bytes', () => {
    const before = parseMap(buildWaterMap());
    const after = applyMapEdit(before, lakeAdd([[1, 1], [9, 1], [5, 9]]));
    const added = after.standingWater![2];

    assert.deepStrictEqual(
      { ...added },
      { ...before.standingWater![0], id: 2, name: 'Lake 3', points: [[1, 1], [9, 1], [5, 9]], height: 55 },
    );
    for (const name of [...OTHERS, 'RiverAreas', 'StandingWaveAreas']) {
      assert.ok(same(payloadOf(after, name), payloadOf(before, name)), `${name} keeps its bytes`);
    }
    assert.deepStrictEqual(after.standingWater!.slice(0, 2), before.standingWater);
    assert.deepStrictEqual(after.problems, []);
  });

  test('a map without water chunks gets them, its first lake, river and wave line taking the defaults', () => {
    const before = parseMap(buildTerrainMap(3, 3, [], []));
    const after = applyMapEdit(before, {
      kind: 'batch',
      edits: [
        lakeAdd([[0, 0], [10, 0], [0, 10]]),
        { kind: 'waterAdd', target: 'river', fields: { name: 'River 1', height: 20, lines: [{ a: [0, 0], b: [0, 10] }, { a: [10, 0], b: [10, 10] }] } },
        { kind: 'waterAdd', target: 'wave', fields: { name: 'Waves 1', points: [[0, 0], [5, 5]], settings: { distanceFromShore: 60 } } },
      ],
    });

    assert.deepStrictEqual(after.standingWater, [{ ...DEFAULT_LAKE, id: 1, name: 'Lake 3', points: [[0, 0], [10, 0], [0, 10]], height: 55 }]);
    assert.deepStrictEqual(after.rivers![0], {
      ...DEFAULT_RIVER,
      id: 1,
      name: 'River 1',
      height: 20,
      lines: [{ a: [0, 0], b: [0, 10] }, { a: [10, 0], b: [10, 10] }],
    });
    assert.deepStrictEqual(after.waves![0], {
      ...DEFAULT_WAVE,
      id: 1,
      name: 'Waves 1',
      points: [[0, 0], [5, 5]],
      settings: { ...DEFAULT_WAVE.settings, distanceFromShore: 60 },
    });
    assert.deepStrictEqual(
      after.chunks.map((chunk) => [chunk.name, chunk.version]),
      [['HeightMapData', 5], ['StandingWaterAreas', 2], ['RiverAreas', 2], ['StandingWaveAreas', 2]],
    );
    assert.deepStrictEqual(after.problems, []);
  });

  test('a lake moves, takes a new height and look, and is deleted, the others keeping theirs', () => {
    const before = parseMap(buildWaterMap());
    const moved = applyMapEdit(before, {
      kind: 'waterSet',
      target: 'lake',
      index: 1,
      fields: { points: [[6, 6], [9, 6], [9, 9], [6, 9]], height: 31, bumpTexture: 'Other.tga', additiveBlend: true },
    });

    assert.deepStrictEqual(moved.standingWater![1], {
      ...before.standingWater![1],
      points: [[6, 6], [9, 6], [9, 9], [6, 9]],
      height: 31,
      bumpTexture: 'Other.tga',
      additiveBlend: true,
    });
    assert.deepStrictEqual(moved.standingWater![0], before.standingWater![0]);

    const deleted = applyMapEdit(moved, { kind: 'waterDelete', target: 'lake', index: 0 });

    assert.deepStrictEqual(deleted.standingWater, [moved.standingWater![1]]);
  });

  test('a river and a wave line change and go; a version 1 wave chunk stays at version 1', () => {
    const before = parseMap(buildWaterMap(1, 1));
    const after = applyMapEdit(before, {
      kind: 'batch',
      edits: [
        { kind: 'waterSet', target: 'river', index: 0, fields: { color: [1, 2, 3], alpha: 0.25, lines: [{ a: [0, 0], b: [4, 0] }, { a: [0, 9], b: [4, 9] }, { a: [0, 19], b: [4, 19] }] } },
        { kind: 'waterSet', target: 'wave', index: 0, fields: { waveTexture: 'w.tga', settings: { finalWidth: 40 } } },
      ],
    });

    assert.deepStrictEqual(after.rivers![0].color, [1, 2, 3]);
    assert.strictEqual(after.rivers![0].lines.length, 3);
    assert.deepStrictEqual(after.waves![0].settings, { ...before.waves![0].settings, finalWidth: 40 });
    assert.strictEqual(after.waves![0].pcaWave, undefined);
    assert.strictEqual(findChunk(after.chunks, 'StandingWaveAreas')!.version, 1);
    assert.deepStrictEqual(COMMON_WAVE_SETTINGS.slice(1), Object.values(after.waves![0].settings).slice(1));

    const gone = applyMapEdit(after, { kind: 'batch', edits: [{ kind: 'waterDelete', target: 'river', index: 0 }, { kind: 'waterDelete', target: 'wave', index: 0 }] });

    assert.deepStrictEqual([gone.rivers, gone.waves], [[], []]);
  });

  test('too few points, a field the record lacks, a bad value and a missing record are refused', () => {
    const map = parseMap(buildWaterMap());

    assert.throws(() => applyMapEdit(map, lakeAdd([[0, 0], [1, 1]])), /at least 3 points/);
    assert.throws(() => applyMapEdit(map, { kind: 'waterSet', target: 'lake', index: 0, fields: { points: [[0, 0], [1, 1]] } }), /at least 3 points/);
    assert.throws(() => applyMapEdit(map, { kind: 'waterSet', target: 'river', index: 0, fields: { lines: [{ a: [0, 0], b: [1, 1] }] } }), /at least 2 cross-sections/);
    assert.throws(() => applyMapEdit(map, { kind: 'waterAdd', target: 'wave', fields: { points: [[0, 0]] } }), /at least 2 points/);
    assert.throws(() => applyMapEdit(map, lakeAdd([[0, 0], [1, 0], [0, 1]], { id: 9 })), /has no id/);
    assert.throws(() => applyMapEdit(map, lakeAdd([[0, 0], [1, 0], [0, 1]], { height: -1 })), /whole number/);
    assert.throws(() => applyMapEdit(map, lakeAdd([[0, 0], [1, 0], [Number.NaN, 1]])), /must be a number/);
    assert.throws(() => applyMapEdit(map, lakeAdd([[0, 0], [1, 0], [0, 1]], { name: 'Lake ☃' })), /cannot store/);
    assert.throws(() => applyMapEdit(map, lakeAdd(Array.from({ length: MAX_WATER_POINTS + 1 }, (_, at): [number, number] => [at, at % 7]))), /holds up to/);
    assert.throws(() => applyMapEdit(map, { kind: 'waterSet', target: 'wave', index: 0, fields: { settings: { speed: 3 } } } as unknown as MapEdit), /not a wave setting/);
    assert.throws(() => applyMapEdit(map, { kind: 'waterDelete', target: 'lake', index: 2 }), /no such water area/);
    assert.throws(() => applyMapEdit(map, { kind: 'waterDelete', target: 'sea', index: 0 } as unknown as MapEdit), /not one the map editor sends/);
  });

  test('a water chunk that could not be read is kept, and edits of it are refused', () => {
    const bytes = buildTerrainMap(3, 3, [], [{ name: 'RiverAreas', version: 3, payload: Uint8Array.of(0, 0, 0, 0) }]);
    const map = parseMap(bytes);

    assert.throws(() => applyMapEdit(map, { kind: 'waterDelete', target: 'river', index: 0 }), /could not be read/);

    const after = applyMapEdit(map, lakeAdd([[0, 0], [1, 0], [0, 1]]));

    assert.strictEqual(after.standingWater!.length, 1);
    assert.ok(same(payloadOf(after, 'RiverAreas'), payloadOf(map, 'RiverAreas')));
  });

  test('each water edit is one undo step, and undoing it gives back the bytes', () => {
    const bytes = buildWaterMap();
    const document: SnapshotDocument<MapFile> = {
      uri: { path: '/maps/a/a.map' } as vscode.Uri,
      snapshot: parseMap(bytes),
      isReadOnly: false,
      views: new Set(),
      dispose: () => undefined,
    };
    const steps: { label?: string; undo: () => void }[] = [];

    recordMapEdit({ fire: (event) => steps.push(event) }, document, { ...lakeAdd([[1, 1], [9, 1], [5, 9]]), label: 'Add lake Lake 3' });
    recordMapEdit({ fire: (event) => steps.push(event) }, document, { kind: 'waterSet', target: 'lake', index: 0, fields: { height: 90 }, label: 'Set water height of Lake to 90' });

    assert.deepStrictEqual(steps.map((step) => step.label), ['Add lake Lake 3', 'Set water height of Lake to 90']);
    steps[1].undo();
    assert.strictEqual(document.snapshot.standingWater![0].height, 40);
    steps[0].undo();
    assert.ok(same(writeMap(document.snapshot), bytes));
  });

  test('a read-only map refuses a water edit', () => {
    const document: SnapshotDocument<MapFile> = {
      uri: { path: '/maps/a/a.map' } as vscode.Uri,
      snapshot: parseMap(buildWaterMap()),
      isReadOnly: true,
      views: new Set(),
      dispose: () => undefined,
    };

    assert.throws(() => recordMapEdit({ fire: () => undefined }, document, { kind: 'waterDelete', target: 'lake', index: 0 }), /read-only/);
  });
});
