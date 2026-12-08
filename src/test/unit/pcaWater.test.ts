import * as assert from 'assert';
import { sendTerrainAssets } from '../../features/map/terrainAssets';
import type { MapStandingWave } from '../../formats/map/mapWater';
import { parseMap } from '../../formats/map/mapFile';
import { readChunks } from '../../formats/w3d/w3dChunks';
import { readMeshMaterials } from '../../formats/w3d/w3dMaterialChunks';
import { MAX_BASIS_FRAMES, getPcaBasisFrame, parsePcaBasis, type PcaBasis } from '../../game/terrain/pcaBasis';
import { getGroundHeight, type TerrainSource } from '../../game/terrain/terrainChunk';
import { getVerticalScale } from '../../game/terrain/verticalScale';
import {
  MAX_GRID_CELLS,
  MAX_GRID_CELLS_PER_AXIS,
  PCA_GRID_CELL,
  PCA_VERTEX_FLOATS,
  buildPcaWaterMesh,
  getGerstnerReach,
  getGerstnerWaves,
  getPcaBasisPath,
  getPcaDisplacement,
  getPcaGate,
  getPcaOpacity,
  getPcaUniforms,
  listPcaWaveLines,
  readPcaMaterial,
  type FxMaterialSource,
  type GerstnerWave,
  type PcaGate,
  type PcaMaterial,
} from '../../game/terrain/pcaWater';
import type { WaterSettingsMessage } from '../../webview/map/protocol';
import { buildStandingWaterPayload, buildTerrainMap, buildWavePayload } from './mapSynth';
import { buildChunk, concatBytes, encodeFloats, encodeName, encodeUints } from './w3dSynth';

const buildBasisText = (frames: number, value: (row: number, block: number, frame: number) => number, speed = 0.7) =>
  [
    `NumFrames: ${frames}`,
    `Speed: ${speed}`,
    ...['Mean', ...Array.from({ length: 12 }, (_, k) => `Basis${k}`)].map(
      (name, row) =>
        `${name}: ${Array.from({ length: frames * 3 }, (_, index) => value(row, Math.floor(index / frames), index % frames)).join(' ')}`,
    ),
  ].join('\r\n');

const SEA: FxMaterialSource = {
  shaderName: 'WaterShader.FX',
  technique: 5,
  properties: new Map<string, string | number | boolean | number[]>([
    ['gwampfreqphasesteepness1', [40, 0.04, 0.5, 1]],
    ['gwampfreqphasesteepness2', [20, 0.03, 0.4, 0.8]],
    ['gwampfreqphasesteepness3', [10, 0.02, 0.3, 0.6]],
    ['pcabumpuvscale', [2, 4]],
    ['pcawaveuvscale', [0.02, 0.01]],
    ['waterpcatexture1', 'SeaCoefficients.tga'],
    ['waterpcatexture2', 'SeaCoefficients2.tga'],
    ['waterpcatexture3', 'None'],
    ['pcafrothtexture', 'SeaFroth.tga'],
  ]),
};

const getSea = (): PcaMaterial => readPcaMaterial([SEA])!;

const referenceDisplacement = (x: number, y: number, z: number, d: [number, number], waves: GerstnerWave[], phases: number[]) => {
  const dirs = [
    d,
    [d[0] - 0.4 * d[1], d[1] + 0.4 * d[0]],
    [d[0] + 0.4 * d[1], d[1] - 0.4 * d[0]],
  ].map(([u, v], i) => (i ? [u / Math.hypot(u, v), v / Math.hypot(u, v)] : [u, v]));
  const jitter = [(x - Math.floor(x)) * 0.0005, (y - Math.floor(y)) * 0.0003, (z - Math.floor(z)) * 0.0003];
  let dx = 0, dy = 0, dz = 0, nx = 0, ny = 0, nz = 1;

  waves.forEach((wave, i) => {
    const w = wave.frequency + jitter[i];
    const theta = w * (x * dirs[i][0] + y * dirs[i][1]) + phases[i];

    dx += 0.75 * (wave.steepness / w) * Math.cos(theta) * dirs[i][0];
    dy += 0.75 * (wave.steepness / w) * Math.cos(theta) * dirs[i][1];
    dz += wave.amplitude * Math.sin(theta);
    nx -= wave.amplitude * w * Math.cos(theta) * dirs[i][0];
    ny -= wave.amplitude * w * Math.cos(theta) * dirs[i][1];
    nz -= wave.steepness * Math.sin(theta);
  });

  const length = Math.hypot(nx, ny, nz);

  return { position: [x + dx, y + dy, z + dz], normal: [nx / length, ny / length, nz / length] };
};

const OPEN: PcaGate = { reference: [0, 0], direction: [0, -1], depthLimit: 40, radius: 500 };

const near = (actual: readonly number[], expected: readonly number[], tolerance = 1e-9) =>
  actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) <= tolerance, `${actual} against ${expected}`));

suite('3D waves (PCA water)', () => {
  suite('the .basis file', () => {
    test('reads its frames, speed, mean and twelve bases, names without casing', () => {
      const basis = parsePcaBasis(buildBasisText(4, (row, block, frame) => row * 100 + block * 10 + frame).toLowerCase()) as PcaBasis;

      assert.strictEqual(basis.frames, 4);
      assert.strictEqual(basis.speed, 0.7);
      assert.strictEqual(basis.rows.length, 13);
      assert.deepStrictEqual([...basis.rows[2].slice(0, 5)], [200, 201, 202, 203, 210]);
    });

    test('says why for a truncated row, a missing row, a bad number or a frame count out of range', () => {
      const full = buildBasisText(3, () => 1);

      assert.match(parsePcaBasis(full.replace(/Basis11:.*$/, 'Basis11: 1 2 3')) as string, /basis11 has 3 numbers where 3 frames need 9/);
      assert.match(parsePcaBasis(full.split('\r\n').slice(0, -1).join('\n')) as string, /no basis11/);
      assert.match(parsePcaBasis(full.replace('Mean: 1', 'Mean: x')) as string, /mean holds something that is not a number/);
      assert.match(parsePcaBasis(full.replace('NumFrames: 3', `NumFrames: ${MAX_BASIS_FRAMES + 1}`)) as string, /not a count/);
      assert.match(parsePcaBasis(full.replace('NumFrames: 3', 'NumFrames: 0')) as string, /not a count/);
      assert.match(parsePcaBasis('Speed: 1') as string, /no NumFrames/);
      assert.match(parsePcaBasis('') as string, /no NumFrames/);
    });

    test('a frame reads blocks X, Z, Y in file order as the shader X, Y, Z, divided by 255 and blended between frames', () => {
      const basis = parsePcaBasis(buildBasisText(2, (row, block, frame) => (row === 0 ? block * 51 + frame * 51 * 3 : row === 1 ? block + 1 : 0), 1 / 30)) as PcaBasis;
      const atStart = getPcaBasisFrame(basis, 0);
      const halfway = getPcaBasisFrame(basis, 0.5);

      near([...atStart.slice(0, 3)], [0, 102 / 255, 51 / 255], 1e-6);
      near([atStart[4], atStart[8], atStart[12]], [1 / 255, 3 / 255, 2 / 255], 1e-6);
      near([halfway[0]], [(0 + 153) / 2 / 255], 1e-6);
      near([...getPcaBasisFrame(basis, 2)], [...atStart], 1e-6);
      near([...getPcaBasisFrame(basis, -1.5)], [...halfway], 1e-6);
    });
  });

  suite('the material', () => {
    test('a WaterShader.FX material with a PCA technique word gives its waves, scales and textures', () => {
      const material = getSea();

      assert.deepStrictEqual(material.gerstner[0], [40, 0.04, 0.5, 1]);
      assert.deepStrictEqual(material.bumpUvScale, [2, 4]);
      assert.deepStrictEqual(material.waveUvScale, [0.02, 0.01]);
      assert.deepStrictEqual(material.coefficientTextures, ['SeaCoefficients.tga', 'SeaCoefficients2.tga', undefined]);
      assert.strictEqual(material.frothTexture, 'SeaFroth.tga');
      assert.strictEqual(getPcaBasisPath(material), 'art/textures/SeaCoefficients.basis');
    });

    test('every PCA word counts, as the game draws them all with PCA_U; other words and effects do not', () => {
      for (const technique of [5, 6, 7, 8]) {
        assert.ok(readPcaMaterial([{ ...SEA, technique }]), `word ${technique}`);
      }
      for (const technique of [0, 1, undefined]) {
        assert.strictEqual(readPcaMaterial([{ ...SEA, technique }]), undefined, `word ${technique}`);
      }
      assert.strictEqual(readPcaMaterial([{ ...SEA, shaderName: 'NormalMapped.fx' }]), undefined);
      assert.strictEqual(readPcaMaterial([]), undefined);
    });

    test('the first value of a name stands and a missing one keeps the effect default', () => {
      const material = readPcaMaterial([
        { shaderName: 'WaterShader.FX', technique: 5, properties: new Map([['gwampfreqphasesteepness1', [9, 0.5, 1, 1]]]) },
        { shaderName: 'WaterShader.FX', technique: 5, properties: new Map([['gwampfreqphasesteepness1', [1, 1, 1, 1]]]) },
      ])!;

      assert.deepStrictEqual(material.gerstner[0], [9, 0.5, 1, 1]);
      assert.deepStrictEqual(material.gerstner[1], [1e-5, 1e-5, 1e-5, 1e-5]);
      assert.deepStrictEqual(material.bumpUvScale, [1.5, 3]);
      assert.strictEqual(getPcaBasisPath(material), undefined);
    });

    test('the preshader scales amplitude by 0.075 and steepness by 0.33; frequency and rate pass through', () => {
      const [first] = getGerstnerWaves(getSea());

      near([first.amplitude, first.frequency, first.rate, first.steepness], [3, 0.04, 0.5, 0.33], 1e-12);
    });

    test('the header word is read off the shader material', () => {
      const header = new Uint8Array(37);

      header.set(encodeName('WaterShader.FX', 32), 1);
      new DataView(header.buffer).setUint32(33, 5, true);

      const mesh = buildChunk(0x050, buildChunk(0x051, buildChunk(0x052, header), true), true);
      const [material] = readMeshMaterials(readChunks(mesh)).fxMaterials;

      assert.strictEqual(material.shaderName, 'WaterShader.FX');
      assert.strictEqual(material.technique, 5);
    });
  });

  suite('the vertex displacement', () => {
    const waves = getGerstnerWaves(getSea());

    test('matches the decoded formula at sample points, jitter and fan included', () => {
      for (const [x, y, z] of [[0, 0, 90], [123.25, -40.5, 90.75], [2000.6, 1500.3, 58.1]]) {
        for (const phases of [[0, 0, 0], [1, -2, 3], [Math.PI / 2, 0.3, -1.1]]) {
          const moved = getPcaDisplacement([x, y, z], z - 20, { ...OPEN, reference: [x, y] }, waves, phases);
          const expected = referenceDisplacement(x, y, z, OPEN.direction, waves, phases);

          near(moved.position, expected.position, 1e-9);
          near(moved.normal, expected.normal, 1e-9);
          assert.strictEqual(moved.isOpen, true);
        }
      }
    });

    test('three crests in phase lift the surface by every amplitude and lay the normal up', () => {
      const moved = getPcaDisplacement([0, 0, 90], 70, { ...OPEN, reference: [0, 0] }, waves, [Math.PI / 2, Math.PI / 2, Math.PI / 2]);

      near(moved.position, [0, 0, 90 + 3 + 1.5 + 0.75], 1e-9);
      near(moved.normal, [0, 0, 1], 1e-9);
    });

    test('the crests travel against the wave direction: toward the land from a seaward normal', () => {
      const single: GerstnerWave[] = [waves[0], { ...waves[1], amplitude: 0, steepness: 0 }, { ...waves[2], amplitude: 0, steepness: 0 }];
      const crestAt = (seconds: number, from: number, to: number) => {
        let best = { y: from, z: -Infinity };

        for (let y = from; y <= to; y += 0.25) {
          const z = getPcaDisplacement([0, y, 90], 0, { ...OPEN, reference: [0, y], depthLimit: 1000 }, single, [single[0].rate * seconds, 0, 0]).position[2];

          if (z > best.z) {
            best = { y, z };
          }
        }
        return best.y;
      };
      const speed = single[0].rate / single[0].frequency;
      const start = crestAt(0, -60, 60);
      const later = crestAt(1, start - 30, start + 30);

      assert.ok(Math.abs(later - start - speed) < 0.5, `${start} then ${later}, speed ${speed}`);
    });

    test('the gate closes past the depth limit or the radius and leaves the vertex flat', () => {
      const deep = getPcaDisplacement([0, 0, 90], 50, { ...OPEN, reference: [0, 0], depthLimit: 40 }, waves, [1, 1, 1]);
      const far = getPcaDisplacement([300, 0, 90], 80, { ...OPEN, reference: [0, 0], radius: 200 }, waves, [1, 1, 1]);

      for (const moved of [deep, far]) {
        assert.deepStrictEqual(moved.position, moved === deep ? [0, 0, 90] : [300, 0, 90]);
        assert.deepStrictEqual(moved.normal, [0, 0, 1]);
        assert.strictEqual(moved.isOpen, false);
      }
      assert.strictEqual(deep.depth, 40);
    });

    test('the shore factor: a floor, the shallows, and the crest foam where the lift passes 0.2', () => {
      const still = getPcaDisplacement([0, 0, 90], 50, { ...OPEN, radius: 0 }, waves, [0, 0, 0]);
      const shallow = getPcaDisplacement([0, 0, 90], 84, { ...OPEN, radius: 0 }, waves, [0, 0, 0]);
      const crest = getPcaDisplacement([0, 0, 90], 80, { ...OPEN, reference: [0, 0] }, waves, [Math.PI / 2, Math.PI / 2, Math.PI / 2]);
      const lift = 5.25;
      const depth = 10 + lift;

      assert.strictEqual(still.shore, 0.125);
      near([shallow.shore], [0.125 + 9 / 30], 1e-12);
      near([crest.shore], [0.125 + 0 + 0.75 * (1 - depth / 40) * ((lift - 0.2) / 3.8) ** 2], 1e-9);
    });

    test('the opacity ramps over ten units of depth to the material alpha', () => {
      near([getPcaOpacity(-2, 0.9), getPcaOpacity(5, 0.9), getPcaOpacity(30, 0.9)], [0, 0.45, 0.9], 1e-12);
    });
  });

  suite('the gate', () => {
    const wave = (points: [number, number][], pcaWave: number | undefined, distanceFromShore = 40): MapStandingWave => ({
      id: 1,
      name: 'Beach',
      layerName: '',
      uvScrollSpeed: 0,
      additiveBlend: false,
      reserved: 0,
      points,
      settings: {
        finalWidth: 28, finalHeight: 18, initialWidthFraction: 50, initialHeightFraction: 100, initialVelocity: 5,
        timeToFade: 2000, timeToCompress: 1000, timeOffsetSecondWave: 3000, distanceFromShore,
      },
      waveTexture: 'wave.tga',
      pcaWave,
    });
    const bed = (_x: number, y: number) => y;

    test('only enablePcaWave lines of two points or more open it, turned to face the lower bed', () => {
      const lines = listPcaWaveLines(
        [wave([[0, 0], [200, 0]], 1), wave([[200, 0], [0, 0]], 1, 60), wave([[0, 0], [200, 0]], 0), wave([[5, 5]], 1), wave([], 1)],
        bed,
      );

      assert.strictEqual(lines.length, 2);
      for (const line of lines) {
        near(line.seaward, [0, -1], 1e-12);
        assert.strictEqual(line.radius, 100);
      }
      assert.deepStrictEqual(lines.map((line) => line.depthLimit), [40, 60]);
    });

    test('a vertex takes the nearest point of a line within its radius; beyond every radius the gate is closed', () => {
      const lines = listPcaWaveLines([wave([[0, 0], [200, 0]], 1), wave([[0, 300], [0, 500]], 1, 30)], bed);
      const inside = getPcaGate(lines, 50, -40);
      const nearer = getPcaGate(lines, 20, 320);
      const outside = getPcaGate(lines, 1000, 1000);

      assert.deepStrictEqual(inside, { reference: [50, 0], direction: lines[0].seaward, depthLimit: 40, radius: 100 });
      assert.deepStrictEqual(nearer.reference, [0, 320]);
      assert.strictEqual(nearer.depthLimit, 30);
      assert.strictEqual(outside.radius, 0);
      assert.deepStrictEqual(outside.reference, [1000, 1000]);
      assert.ok(outside.depthLimit > 0);
    });
  });

  suite('the mesh', () => {
    test('a square is a grid of whole cells, shared corners, each vertex with its bed and gate', () => {
      const mesh = buildPcaWaterMesh([[0, 0], [100, 0], [100, 100], [0, 100]], 90, [], () => 80)!;

      assert.strictEqual(mesh.cell, PCA_GRID_CELL);
      assert.strictEqual(mesh.vertices.length / PCA_VERTEX_FLOATS, 36);
      assert.strictEqual(mesh.indices.length / 3, 50);
      assert.deepStrictEqual([...mesh.vertices.slice(0, PCA_VERTEX_FLOATS)], [0, 0, 90, 0, 0, 80, 1, 0, 40, 0]);
      assert.strictEqual(mesh.openVertices, 0);
    });

    test('a concave outline is covered exactly, edge cells clipped and ear-clipped', () => {
      const outline: [number, number][] = [[0, 0], [95, 0], [95, 35], [35, 35], [35, 95], [0, 95]];
      const mesh = buildPcaWaterMesh(outline, 0, [], () => undefined)!;
      let area = 0;

      for (let at = 0; at < mesh.indices.length; at += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => mesh.indices[at + k] * PCA_VERTEX_FLOATS);
        const v = mesh.vertices;

        area += Math.abs((v[b] - v[a]) * (v[c + 1] - v[a + 1]) - (v[c] - v[a]) * (v[b + 1] - v[a + 1])) / 2;
      }
      assert.ok(Math.abs(area - (95 * 35 + 35 * 60)) < 1e-3, `${area}`);
      assert.strictEqual(mesh.vertices[5], -1e4);
    });

    test('a vast body gets coarser cells so the grid never passes its budget', () => {
      const side = 400_000;
      const mesh = buildPcaWaterMesh([[0, 0], [side, 0], [side, side], [0, side]], 0, [], () => 0)!;
      const cells = (side / mesh.cell) ** 2;

      assert.ok(mesh.cell > PCA_GRID_CELL);
      assert.ok(cells <= MAX_GRID_CELLS + 1, `${cells}`);
      assert.ok(side / mesh.cell <= MAX_GRID_CELLS_PER_AXIS);
      assert.ok(mesh.vertices.length / PCA_VERTEX_FLOATS <= (Math.sqrt(MAX_GRID_CELLS) + 1) ** 2);
    });

    test('a long thin body is held on its long axis', () => {
      const mesh = buildPcaWaterMesh([[0, 0], [100_000, 0], [100_000, 10], [0, 10]], 0, [], () => 0)!;

      assert.ok(100_000 / mesh.cell <= MAX_GRID_CELLS_PER_AXIS);
    });

    test('fewer than three points, or one not finite, builds nothing', () => {
      assert.strictEqual(buildPcaWaterMesh([[0, 0], [1, 1]], 0, [], () => 0), undefined);
      assert.strictEqual(buildPcaWaterMesh([[0, 0], [1, 1], [Number.NaN, 2]], 0, [], () => 0), undefined);
    });

    test('vertices near a PCA shoreline carry its gate', () => {
      const lines = listPcaWaveLines(
        [{ id: 1, name: '', layerName: '', uvScrollSpeed: 0, additiveBlend: false, reserved: 0, points: [[0, 50], [100, 50]], settings: { distanceFromShore: 40 } as MapStandingWave['settings'], waveTexture: '', pcaWave: 1 }],
        (_x, y) => y,
      );
      const mesh = buildPcaWaterMesh([[0, 0], [100, 0], [100, 100], [0, 100]], 90, lines, (_x, y) => y)!;

      assert.ok(mesh.openVertices > 0 && mesh.openVertices < 36);
    });
  });

  suite("against mint2's numbers", () => {
    test('the displacement, shore factor, normal and depth of the vertex stage', () => {
      const waves = getGerstnerWaves(getSea());
      const cases: [[number, number, number], number, [number, number], [number, number], number, number, Record<number, number[]>][] = [
        [[0, 0, 90], 70, [0, 0], [0, -1], 40, 500, {
          0: [-0.306398, -19.209389, 90, 0.125, -0.010973, 0.173047, 0.984852, 20],
          0.5: [-0.324293, -18.817471, 91.152298, 0.147194, -0.012734, 0.200294, 0.979653, 21.152298],
          1.7: [-0.50069, -14.86522, 93.563164, 0.366406, -0.016109, 0.245274, 0.96932, 23.563164],
          13: [3.150232, -3.909149, 88.804352, 0.125, -0.009102, 0.097081, 0.995235, 18.804352],
        }],
        [[123.25, -40.5, 90.75], 80, [100, -60], [0.6, -0.8], 40, 200, {
          0: [117.501755, -36.6255, 87.857262, 0.363091, 0.048051, -0.045753, 0.997796, 7.857262],
          1.7: [122.760818, -39.069801, 87.226822, 0.384106, -0.01339, 0.019838, 0.999714, 7.226822],
        }],
        [[2000.625, 1500.375, 58.125], 50, [1980, 1490], [-0.28, 0.96], 25, 60, {
          0.5: [1999.887817, 1493.110962, 54.319313, 0.481023, -0.004326, 0.03438, 0.999399, 4.319313],
          13: [2005.632568, 1500.731567, 54.687283, 0.468757, -0.0281, 0.045343, 0.998576, 4.687283],
        }],
        [[300, 200, 30], 26, [300, 150], [0, -1], 25, 80, {
          0: [295.903046, 198.148392, 26.095461, 0.621818, 0.010523, -0.020325, 0.999738, 0.095461],
          1.7: [298.23703, 191.312469, 26.777489, 0.599084, 0.002408, 0.064108, 0.99794, 0.777489],
        }],
        [[10, 10, 30], -5, [0, 0], [1, 0], 25, 100, {
          1.7: [10, 10, 30, 0.125, 0, 0, 1, 35],
        }],
      ];

      for (const [position, bed, reference, direction, depthLimit, radius, times] of cases) {
        for (const [seconds, expected] of Object.entries(times)) {
          const moved = getPcaDisplacement(position, bed, { reference, direction, depthLimit, radius }, waves, waves.map((wave) => wave.rate * Number(seconds)));

          near([...moved.position, moved.shore, ...moved.normal, moved.depth], expected, 2e-4);
        }
      }
    });

    test('the mesh and its gate, worked in single precision', () => {
      const samples = new Uint16Array(64 * 64).map((_, index) => 100 + 30 * (index % 64));
      const source: TerrainSource = { width: 64, height: 64, border: 0, samples, verticalScale: getVerticalScale(2) };
      const bed = (x: number, y: number) => getGroundHeight(source, x, y);
      const wave = (points: [number, number][], pcaWave: number, distanceFromShore: number): MapStandingWave =>
        ({ id: 1, name: '', layerName: '', uvScrollSpeed: 0, additiveBlend: false, reserved: 0, points, settings: { distanceFromShore } as MapStandingWave['settings'], waveTexture: '', pcaWave });
      const lines = listPcaWaveLines(
        [wave([[100.5, 60.25], [380.75, 90.5]], 1, 25), wave([[420, 120], [440.25, 260.5], [300, 380]], 1, 33), wave([[50, 200], [60, 300]], 0, 40)],
        bed,
      );
      const mesh = buildPcaWaterMesh([[13.25, 21.75], [401.875, 33.125], [455.5, 288.75], [250.25, 410.375], [30.625, 350]], 30, lines, bed)!;
      const vertex = (index: number) => [...mesh.vertices.slice(index * PCA_VERTEX_FLOATS, (index + 1) * PCA_VERTEX_FLOATS)];
      let passing = 0;

      for (let index = 0; index < mesh.vertices.length / PCA_VERTEX_FLOATS; index++) {
        const [x, y, z, rx, ry, under, , , depthLimit, radius] = vertex(index);

        passing += z - under < depthLimit && Math.hypot(x - rx, y - ry) < radius ? 1 : 0;
      }
      near(lines[0].seaward, [-0.10731598, 0.9942249], 1e-7);
      near([lines[1].radius], [163.10394], 1e-4);
      assert.strictEqual(mesh.vertices.length / PCA_VERTEX_FLOATS, 444);
      assert.strictEqual(mesh.indices.length / 3, 768);
      assert.strictEqual(mesh.openVertices, 363);
      assert.strictEqual(passing, 363);
      near(vertex(0), [14.308645, 41.75, 30, 100.5, 60.25, 5.583044, -0.10731598, 0.9942249, 25, 140.93893], 1e-4);
      assert.strictEqual(vertex(0)[0], Math.fround(14.308645));
      near(vertex(40), [353.25, 31.701752, 30, 347.29315, 86.88869, 45.302734, -0.10731598, 0.9942249, 25, 140.93893], 1e-4);
      near(vertex(333), [233.25, 301.75, 30, 300, 380, 31.240234, -0.9079594, -0.41905817, 33, 163.10394], 1e-4);
    });
  });

  suite('the per-frame uniforms', () => {
    test('phases are folded in double precision, so a long-running clock keeps them exact', () => {
      const material = getSea();
      const seconds = 1e7 + 0.25;
      const { waves, angles } = getPcaUniforms(material, 1, 0.5, seconds);
      const fold = (angle: number) => angle - 2 * Math.PI * Math.floor(angle / (2 * Math.PI) + 0.5);

      getGerstnerWaves(material).forEach((wave, index) => {
        near([waves[index * 4 + 2]], [Math.fround(fold(wave.rate * seconds))], 1e-6);
        assert.ok(Math.abs(waves[index * 4 + 2]) <= Math.PI);
      });
      near(angles, [Math.cos(0.75), Math.sin(0.75), Math.cos(1.25), Math.sin(1.25)], 1e-12);
    });

    test('without a basis the struct is the effect default, a mean straight up', () => {
      const { basis } = getPcaUniforms(getSea(), 0, 0, 3);

      assert.deepStrictEqual([...basis.slice(0, 4)], [0, 0, 1, 0]);
      assert.ok(basis.slice(4).every((value) => value === 0));
    });

    test('the reach the box grows by is twice the largest move', () => {
      const [across, up] = getGerstnerReach(getSea());
      const waves = getGerstnerWaves(getSea());

      near([up], [2 * waves.reduce((sum, wave) => sum + wave.amplitude, 0)], 1e-12);
      near([across], [2 * waves.reduce((sum, wave) => sum + (0.75 * wave.steepness) / wave.frequency, 0)], 1e-12);
    });
  });

  suite('the host', () => {
    const buildSeaModel = () => {
      const property = (type: number, name: string, value: Uint8Array) =>
        buildChunk(0x053, concatBytes(encodeUints(type, name.length + 1), encodeName(name, name.length + 1), value));
      const text = (value: string) => concatBytes(encodeUints(value.length + 1), encodeName(value, value.length + 1));
      const header = new Uint8Array(37);

      header.set(encodeName('WaterShader.FX', 32), 1);
      new DataView(header.buffer).setUint32(33, 5, true);
      return buildChunk(0x000, buildChunk(0x050, buildChunk(0x051, concatBytes(
        buildChunk(0x052, header),
        property(1, 'WaterPCATexture1', text('SeaCoefficients.tga')),
        property(1, 'PCAFrothTexture', text('SeaFroth.tga')),
        property(5, 'GWAmpFreqPhaseSteepness1', encodeFloats(40, 0.04, 0.5, 1)),
      ), true), true), true);
    };
    const buildMap = () =>
      buildTerrainMap(2, 2, [], [
        { name: 'StandingWaterAreas', version: 2, payload: buildStandingWaterPayload([{ name: 'Sea', height: 10, points: [[0, 0], [10, 0], [10, 10]], fxShader: 'wtr_Sea.w3d' }]) },
        { name: 'StandingWaveAreas', version: 2, payload: buildWavePayload([], 2) },
      ]);
    const send = async (files: Map<string, Uint8Array>) => {
      const sent: { kind: string }[] = [];

      await sendTerrainAssets(
        parseMap(buildMap()),
        { readTerrainBlock: async () => undefined, readFile: async (path) => files.get(path.toLowerCase().split('/').pop()!) },
        (message) => sent.push(message as { kind: string }),
      );
      return {
        settings: sent.find((message) => message.kind === 'waterSettings') as WaterSettingsMessage,
        names: sent.filter((message) => message.kind === 'terrainAsset').map((message) => (message as unknown as { name: string }).name),
      };
    };

    test('sends a PCA material with its basis and asks for its textures', async () => {
      const files = new Map([
        ['wtr_sea.w3d', buildSeaModel()],
        ['seacoefficients.basis', new TextEncoder().encode(buildBasisText(2, () => 128))],
      ]);
      const { settings, names } = await send(files);
      const pca = settings.materials[0].material.pca!;

      assert.deepStrictEqual(settings.problems.filter((line) => /material/.test(line)), []);
      assert.strictEqual(pca.basis?.frames, 2);
      assert.deepStrictEqual(pca.gerstner[0], [40, Math.fround(0.04), 0.5, 1]);
      assert.ok(names.includes('seacoefficients.tga') && names.includes('seafroth.tga'), names.join());
    });

    test('a basis that is missing or malformed is a problem line, and the material still draws flat', async () => {
      const missing = await send(new Map([['wtr_sea.w3d', buildSeaModel()]]));
      const broken = await send(new Map([
        ['wtr_sea.w3d', buildSeaModel()],
        ['seacoefficients.basis', new TextEncoder().encode('NumFrames: 2\nMean: 1 2')],
      ]));

      assert.match(missing.settings.problems.join(), /art\/textures\/SeaCoefficients\.basis is not in the load order/);
      assert.match(broken.settings.problems.join(), /mean has 2 numbers where 2 frames need 6/);
      assert.strictEqual(broken.settings.materials[0].material.pca?.basis, undefined);
    });
  });
});
