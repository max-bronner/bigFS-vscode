import * as assert from 'assert';
import { createToolRegistry } from '../../core/toolRegistry';
import { createEmitterPlayer, sampleEmitterCurve } from '../../formats/w3d/w3dEmitterPlayer';
import type { EmitterPlacement } from '../../formats/w3d/w3dEmitterPlayer';
import { readW3dEmitters } from '../../formats/w3d/w3dEmitters';
import type { W3dEmitter } from '../../formats/w3d/w3dEmitters';
import { parseW3d } from '../../formats/w3d/w3dTools';
import { buildW3dScene } from '../../formats/w3d/w3dScene';
import { buildChunk, concatBytes, encodeFloats, encodeName, encodeUints, mesh } from './w3dSynth';

interface EmitterSpec {
  name?: string;
  texture?: string;
  lifetime?: number;
  rate?: number;
  maxEmissions?: number;
  velocity?: number[];
  acceleration?: number[];
  burst?: number;
  creationClass?: number;
  creation?: number[];
  destBlend?: number;
  srcBlend?: number;
  frameMode?: number;
  firstFrame?: number;
  colours?: [number, number[]][];
  opacities?: [number, number][];
  sizes?: [number, number][];
  sizeRandom?: number;
}

const volume = (classId: number, values: number[]) =>
  concatBytes(encodeUints(classId), encodeFloats(...values, 0, 0, 0).slice(0, 12), new Uint8Array(16));

const emitterChunk = (spec: EmitterSpec = {}) => {
  const info = new Uint8Array(332);

  info.set(encodeName(spec.texture ?? 'Spark.tga', 260));
  info.set(encodeFloats(0, 0, spec.lifetime ?? 1, spec.rate ?? 30, spec.maxEmissions ?? 0, 0, 0, 0, 0, 0), 260);
  info.set(encodeFloats(...(spec.velocity ?? [0, 0, 0]), ...(spec.acceleration ?? [0, 0, 0])), 300);
  const shader = new Uint8Array(16);

  shader[3] = spec.destBlend ?? 1;
  shader[7] = spec.srcBlend ?? 1;
  const infoV2 = concatBytes(
    encodeUints(spec.burst ?? 1),
    volume(spec.creationClass ?? 0, spec.creation ?? [0, 0, 0]),
    volume(0, [0, 0, 0]),
    encodeFloats(0, 0),
    shader,
    encodeUints(0, spec.frameMode ?? 0),
    new Uint8Array(24),
  );
  const colours = spec.colours ?? [[0, [255, 255, 255]]];
  const opacities = spec.opacities ?? [[0, 1]];
  const sizes = spec.sizes ?? [[0, 1]];
  const props = concatBytes(
    encodeUints(colours.length, opacities.length, sizes.length),
    new Uint8Array(4),
    encodeFloats(0, spec.sizeRandom ?? 0),
    new Uint8Array(16),
    ...colours.map(([time, rgb]) => concatBytes(encodeFloats(time), Uint8Array.from([...rgb, 0]))),
    ...opacities.map(([time, value]) => encodeFloats(time, value)),
    ...sizes.map(([time, value]) => encodeFloats(time, value)),
  );

  return buildChunk(
    0x500,
    concatBytes(
      buildChunk(0x501, concatBytes(encodeUints(0x20000), encodeName(spec.name ?? 'E_Test', 16))),
      buildChunk(0x503, info),
      buildChunk(0x504, infoV2),
      buildChunk(0x505, props),
      buildChunk(0x50b, concatBytes(encodeUints(0, 0, 0, 0), encodeFloats(0, spec.firstFrame ?? 0))),
    ),
    true,
  );
};

const parseEmitter = (spec?: EmitterSpec): W3dEmitter => {
  const [emitter] = readW3dEmitters([{ type: 0x500, payload: emitterChunk(spec).subarray(8) }]);

  return emitter;
};

const still: EmitterPlacement = { origin: [0, 0, 0], turn: (vector) => vector };

const hlodWithAggregate = (aggregate: string, bone: number) => {
  const subObject = (name: string, at: number) =>
    buildChunk(0x704, concatBytes(encodeUints(at), encodeName(name, 32)));
  const array = (type: number, ...subs: Uint8Array[]) =>
    buildChunk(type, concatBytes(buildChunk(0x703, concatBytes(encodeUints(subs.length), encodeFloats(0))), ...subs), true);

  return buildChunk(
    0x700,
    concatBytes(
      buildChunk(0x701, concatBytes(encodeUints(0x10000, 1), encodeName('UNIT', 16), encodeName('', 16))),
      array(0x702, subObject('UNIT.BODY', 0)),
      array(0x705, subObject(aggregate, bone)),
    ),
    true,
  );
};

suite('W3D emitters', () => {
  test('an emitter chunk reads its texture, timing, volumes, blend, sheet and curves', () => {
    const emitter = parseEmitter({
      name: 'E_Fire',
      texture: 'Flame.tga',
      lifetime: 2,
      rate: 30.5,
      velocity: [1.5, 0, 5],
      burst: 3,
      creationClass: 1,
      creation: [22, 0, 0],
      frameMode: 3,
      firstFrame: 5,
      colours: [[0, [0, 0, 0]], [1, [255, 128, 0]]],
      opacities: [[0, 0.5]],
      sizes: [[0, 0.5], [2, 1.5]],
      sizeRandom: 0.05,
    });

    assert.strictEqual(emitter.name, 'E_Fire');
    assert.strictEqual(emitter.textureName, 'Flame.tga');
    assert.deepStrictEqual([emitter.lifetime, emitter.emissionRate, emitter.burstSize], [2, 30.5, 3]);
    assert.deepStrictEqual(emitter.velocity, [1.5, 0, 5]);
    assert.deepStrictEqual(emitter.creationVolume, { shape: 'sphere', values: [22, 0, 0] });
    assert.strictEqual(emitter.blend, 'additive');
    assert.deepStrictEqual([emitter.sheetSide, emitter.firstFrame], [8, 5]);
    assert.deepStrictEqual(emitter.colors.map((key) => key.value), [[0, 0, 0], [1, 128 / 255, 0]]);
    assert.deepStrictEqual(emitter.sizes.map((key) => [key.time, key.value]), [[0, 0.5], [2, 1.5]]);
    assert.ok(Math.abs(emitter.sizeRandom - 0.05) < 1e-6);
  });

  test('a destination blend of inverse source alpha reads as an alpha blend, and a chunk cut short reads as none', () => {
    assert.strictEqual(parseEmitter({ destBlend: 5, srcBlend: 2 }).blend, 'alpha');
    assert.deepStrictEqual(
      readW3dEmitters([{ type: 0x500, payload: buildChunk(0x501, new Uint8Array(20)) }]),
      [],
    );
  });

  test('keys that run past the bytes are cut where the bytes end', () => {
    const chunk = emitterChunk({ sizes: [[0, 1]] });
    const props = findProps(chunk);

    new DataView(props.buffer, props.byteOffset).setUint32(8, 400, true);
    const [emitter] = readW3dEmitters([{ type: 0x500, payload: chunk.subarray(8) }]);

    assert.strictEqual(emitter.sizes.length, 1);
  });

  test('a particle takes a curve linearly by age and holds its ends', () => {
    const keys = [{ time: 0, value: 0 }, { time: 2, value: 4 }];
    const mix = (from: number, to: number, along: number) => from + (to - from) * along;

    assert.strictEqual(sampleEmitterCurve(keys, 1, 9, mix), 2);
    assert.strictEqual(sampleEmitterCurve(keys, 5, 9, mix), 4);
    assert.strictEqual(sampleEmitterCurve([], 1, 9, mix), 9);
  });

  test('a player emits the rate times the lifetime, sizes them by age and drops them at the end of their life', () => {
    const emitter = parseEmitter({ lifetime: 1, rate: 30, sizes: [[0, 1], [1, 3]] });
    const player = createEmitterPlayer([emitter]);

    player.stepTo(0.5, () => still);
    const half = player.systems[0].particles;

    assert.ok(half.length >= 14 && half.length <= 16);
    assert.ok(Math.abs(half[0].size - 2) < 0.15);
    player.stepTo(2, () => still);
    assert.ok(player.systems[0].particles.length <= 31 && player.systems[0].particles.length >= 28);
    assert.ok(player.systems[0].particles.every((particle) => particle.age <= 30));
  });

  test('velocity and acceleration move a particle in the placement\'s turn, and the origin carries the emitter', () => {
    const emitter = parseEmitter({ lifetime: 10, rate: 1, velocity: [1, 0, 0], acceleration: [0, 2, 0] });
    const player = createEmitterPlayer([emitter]);
    const turned: EmitterPlacement = { origin: [5, 0, 0], turn: ([x, y, z]) => [-y, x, z] };

    player.stepTo(2, () => turned);
    const [particle] = player.systems[0].particles;

    assert.ok(particle.position[0] < 5 && particle.position[1] > 0);
    assert.deepStrictEqual(player.systems[0].origin, [5, 0, 0]);
  });

  test('an emitter with a limit stops after it, and a restart starts the same picture over', () => {
    const player = createEmitterPlayer([parseEmitter({ lifetime: 5, rate: 10, maxEmissions: 4, creation: [1, 1, 1] })]);

    player.stepTo(3, () => still);
    assert.strictEqual(player.systems[0].particles.length, 4);
    const first = player.systems[0].particles.map((particle) => [...particle.position]);

    player.restart();
    player.stepTo(3, () => still);
    assert.deepStrictEqual(player.systems[0].particles.map((particle) => [...particle.position]), first);
  });

  test('the definition the renderer draws by carries the blend, texture and 8 by 8 sheet', () => {
    const player = createEmitterPlayer([parseEmitter({ destBlend: 5, srcBlend: 2, frameMode: 3, texture: 'Atlas.tga' })]);
    const [definition] = [...player.definitions.values()];

    assert.deepStrictEqual(
      [definition.shader, definition.particleName, definition.flipbook?.framesPerRow, definition.flipbook?.totalFrames],
      ['ALPHA', 'Atlas.tga', 8, 64],
    );
  });

  test('a file of emitters alone is a scene, and an aggregate puts its file\'s emitters on its bone', async () => {
    const emitterFile = emitterChunk({ name: 'E_FIRE_SM' });
    const files = new Map<string, Uint8Array>([['e_fire_sm.w3d', emitterFile]]);
    const loadFile = async (name: string) => files.get(name.toLowerCase());
    const alone = await buildW3dScene(emitterFile, loadFile, createToolRegistry());
    const model = concatBytes(mesh('BODY'), hlodWithAggregate('E_FIRE_SM', 0));
    const attached = await buildW3dScene(model, loadFile, createToolRegistry());
    const unfound = await buildW3dScene(concatBytes(mesh('BODY'), hlodWithAggregate('E_GRFLAME', 0)), loadFile, createToolRegistry());

    assert.deepStrictEqual(alone.emitters?.map((scene) => [scene.emitter.name, scene.bone]), [['E_FIRE_SM', undefined]]);
    assert.deepStrictEqual(attached.emitters?.map((scene) => [scene.source, scene.bone]), [['E_FIRE_SM', 0]]);
    assert.deepStrictEqual(unfound.missingAggregates, ['E_GRFLAME']);
    assert.strictEqual(unfound.emitters, undefined);
    assert.strictEqual(parseW3d(model).emitters.length, 0);
  });
});

const findProps = (chunk: Uint8Array): Uint8Array => {
  const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  let at = 8;

  while (at + 8 <= chunk.length) {
    const size = view.getUint32(at + 4, true) & 0x7fffffff;

    if (view.getUint32(at, true) === 0x505) {
      return chunk.subarray(at + 8, at + 8 + size);
    }
    at += 8 + size;
  }
  throw new Error('no properties chunk');
};
