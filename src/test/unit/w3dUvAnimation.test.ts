import * as assert from 'assert';
import { readW3dChunkTree, writeW3dChunkTree } from '../../formats/w3d/w3dChunkTree';
import { readMeshMaterials } from '../../formats/w3d/w3dMaterialChunks';
import { readChunks } from '../../formats/w3d/w3dChunks';
import { parseW3d } from '../../formats/w3d/w3dTools';
import { isSurfaceAnimated } from '../../formats/w3d/isSurfaceAnimated';
import {
  createUvMapper,
  isUvMapperAnimated,
  parseUvMapper,
  sampleUvTransform,
  UV_MAPPER,
} from '../../formats/w3d/w3dUvMapper';
import { formatUvMapperArgs, setW3dUvMapper } from '../../formats/w3d/writeUvMapper';
import { applyMapper, UV_UNIFORMS } from '../../webview/shared/applyMapper';
import { applyMaterialMapper, listMaterialMappers } from '../../webview/preview/listMaterialMappers';
import type { SceneMesh } from '../../formats/w3d/w3dScene';
import { buildChunk, concatBytes, encodeFloats, encodeName, encodeUints } from './w3dSynth';

const text = (value: string) => encodeName(value, value.length + 1);

const buildMesh = (attributes: number, args0?: string, args1?: string, name = 'BODY') => {
  const header = new Uint8Array(116);
  const info = new Uint8Array(32);

  header.set(encodeName(name, 16), 8);
  header.set(encodeName('UNIT', 16), 24);
  new DataView(header.buffer).setUint32(40, 2, true);
  new DataView(header.buffer).setUint32(44, 4, true);
  new DataView(info.buffer).setUint32(0, attributes, true);

  return buildChunk(
    0x000,
    concatBytes(
      buildChunk(0x01f, header),
      buildChunk(0x002, encodeFloats(0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0)),
      buildChunk(0x020, concatBytes(encodeUints(0, 1, 2, 0), encodeFloats(0, 0, 1, 0), encodeUints(1, 3, 2, 0), encodeFloats(0, 0, 1, 0))),
      buildChunk(
        0x02a,
        buildChunk(
          0x02b,
          concatBytes(
            buildChunk(0x02c, text('Material #1')),
            buildChunk(0x02d, info),
            ...(args0 === undefined ? [] : [buildChunk(0x02e, text(args0))]),
            ...(args1 === undefined ? [] : [buildChunk(0x02f, text(args1))]),
          ),
          true,
        ),
        true,
      ),
      buildChunk(0x030, buildChunk(0x031, buildChunk(0x032, text('A.tga')), true), true),
      buildChunk(
        0x038,
        concatBytes(
          buildChunk(0x039, encodeUints(0)),
          buildChunk(0x048, concatBytes(buildChunk(0x049, encodeUints(0)), buildChunk(0x04a, encodeFloats(0, 0, 1, 0, 0, 1, 1, 1))), true),
        ),
        true,
      ),
    ),
    true,
  );
};

const readTree = (bytes: Uint8Array) => {
  const tree = readW3dChunkTree(bytes);

  if ('error' in tree) {
    throw new Error(tree.error);
  }
  return tree.chunks;
};

const readMaterials = (bytes: Uint8Array) => readMeshMaterials(readChunks(readChunks(bytes)[0].payload));

const TARGET = { container: 'UNIT', mesh: 'BODY', material: 0 } as const;

suite('W3D texture animation', () => {
  test('a step scroll jumps by its step each whole period and holds at zero steps a second', () => {
    const mapper = parseUvMapper(UV_MAPPER.STEP_LINEAR_OFFSET, 'UStep=0.25\r\nVStep=0\r\nSPS=10.0; Steps per second');
    const offsetAt = (seconds: number) => sampleUvTransform(mapper, seconds).offset;

    assert.deepStrictEqual(offsetAt(0.05), [0, 0]);
    assert.deepStrictEqual(offsetAt(0.1), [0.75, 0]);
    assert.deepStrictEqual(offsetAt(0.35), [0.25, 0]);
    assert.deepStrictEqual(sampleUvTransform(parseUvMapper(UV_MAPPER.STEP_LINEAR_OFFSET, 'UStep=0.25\nSPS=0'), 5).offset, [0, 0]);
    assert.strictEqual(isUvMapperAnimated(mapper), true);
    assert.strictEqual(isUvMapperAnimated(parseUvMapper(UV_MAPPER.STEP_LINEAR_OFFSET, 'UStep=0.25')), false);
  });

  test('a random mapper holds its offset for a frame, differs between frames and stays within its range', () => {
    const mapper = parseUvMapper(UV_MAPPER.RANDOM, 'FPS=10\r\nUPerSec=0\r\nVPerSec=-0.05');
    const offsets = Array.from({ length: 50 }, (_, frame) => sampleUvTransform(mapper, frame / 10 + 0.01).offset);

    assert.deepStrictEqual(sampleUvTransform(mapper, 0.01), sampleUvTransform(mapper, 0.09));
    assert.ok(new Set(offsets.map(([, v]) => v)).size > 40);
    for (const [u, v] of offsets) {
      assert.strictEqual(u, 0);
      assert.ok(v <= 0 && v > -0.05);
    }
    assert.strictEqual(isUvMapperAnimated(mapper), true);
    assert.strictEqual(isUvMapperAnimated(parseUvMapper(UV_MAPPER.RANDOM, 'FPS=10')), false);
  });

  test('a screen mapper tiles by its scale and asks the shader for coordinates with or without normals', () => {
    const calls: [string, unknown][] = [];
    const gl = {
      uniform4fv: (name: string, value: unknown) => calls.push([name, value]),
      uniform2fv: () => undefined,
      uniform1i: (name: string, value: unknown) => calls.push([name, value]),
    } as unknown as WebGLRenderingContext;
    const mapper = parseUvMapper(UV_MAPPER.SCREEN, 'UScale=3\r\nVScale=3');

    assert.deepStrictEqual(sampleUvTransform(mapper, 9).linear, [3, 0, 0, 3]);
    applyMapper(gl, ((name: string) => name) as never, UV_UNIFORMS, mapper, 0, false);
    assert.deepStrictEqual(calls.find(([name]) => name === 'uvGenerated'), ['uvGenerated', UV_MAPPER.SCREEN]);
    calls.length = 0;
    applyMapper(gl, ((name: string) => name) as never, UV_UNIFORMS, parseUvMapper(UV_MAPPER.ENVIRONMENT), 0, false);
    assert.deepStrictEqual(calls.find(([name]) => name === 'uvGenerated'), ['uvGenerated', 0]);
  });

  test('a mapper built from a message keeps known finite fields and clamps its type', () => {
    const mapper = createUvMapper(0x104, { uPerSecond: 2, vPerSecond: Number.NaN, nonsense: 5, uScale: '3' as unknown as number });

    assert.strictEqual(mapper.type, 0xff);
    assert.strictEqual(mapper.uPerSecond, 2);
    assert.strictEqual(mapper.vPerSecond, 0);
    assert.strictEqual(mapper.uScale, 1);
    assert.strictEqual('nonsense' in mapper, false);
  });

  test('writing arguments keeps a line\'s spelling and comment, drops what the type no longer reads and adds what is new', () => {
    const mapper = createUvMapper(UV_MAPPER.LINEAR_OFFSET, { uPerSecond: 0.5, vPerSecond: 0.25, uScale: 2, vScale: 1 });
    const patched = formatUvMapperArgs(mapper, 'UperSec=0.1; typo kept\r\nSpeed=3\r\nVScale=9');

    assert.strictEqual(patched, 'UperSec=0.5; typo kept\r\nVScale=1\r\nVPerSec=0.25\r\nUScale=2');
    assert.deepStrictEqual(parseUvMapper(UV_MAPPER.LINEAR_OFFSET, patched), { ...mapper });
  });

  test('changing a stage\'s mapper rewrites only its attribute bits and argument chunk', () => {
    const bytes = buildMesh(0x00040400, 'UPerSec=0.5\r\nVPerSec=0\r\nUScale=1\r\nVScale=1', 'UPerSec=1\r\nVPerSec=0');
    const chunks = readTree(bytes);
    const edited = setW3dUvMapper(chunks, { ...TARGET, stage: 1 }, createUvMapper(UV_MAPPER.ROTATE, { speed: 0.25, uCenter: 0.5, vCenter: 0.5 }));

    assert.ok(edited);
    const written = writeW3dChunkTree(edited);
    const [first, second] = readMaterials(written).vertexMaterials;
    const original = readMaterials(bytes).vertexMaterials[0];

    assert.strictEqual(first.attributes, 0x00040800);
    assert.strictEqual(first.mapperArgs0, original.mapperArgs0);
    assert.strictEqual(first.mapperArgs1, 'Speed=0.25\r\nUCenter=0.5\r\nVCenter=0.5\r\nUScale=1\r\nVScale=1');
    assert.strictEqual(second, undefined);
    const draw = parseW3d(written).meshes[0].draws[0];

    assert.strictEqual(draw.surface.mappers?.[1].type, UV_MAPPER.ROTATE);
    assert.strictEqual(draw.surface.mappers?.[1].speed, 0.25);
    assert.strictEqual(draw.surface.mappers?.[0].uPerSecond, 0.5);
    assert.strictEqual(isSurfaceAnimated(draw.surface), true);
  });

  test('an untouched file reads and writes the same bytes, and a missing argument chunk is added in order', () => {
    const bytes = buildMesh(0x00000400, 'UPerSec=1', undefined);

    assert.deepStrictEqual(writeW3dChunkTree(readTree(bytes)), bytes);
    const edited = setW3dUvMapper(readTree(bytes), { ...TARGET, stage: 1 }, createUvMapper(UV_MAPPER.STEP_LINEAR_OFFSET, { uStep: 0.5, stepsPerSecond: 4 }));
    const material = readChunks(readChunks(readChunks(writeW3dChunkTree(edited!))[0].payload).find((chunk) => chunk.type === 0x02a)!.payload);
    const children = readChunks(material[0].payload).map((chunk) => chunk.type);

    assert.deepStrictEqual(children, [0x02c, 0x02d, 0x02e, 0x02f]);
  });

  test('a mapper with no arguments drops its chunk, and a mesh or material that is not there changes nothing', () => {
    const chunks = readTree(buildMesh(0x00040000, 'UPerSec=1'));
    const dropped = setW3dUvMapper(chunks, { ...TARGET, stage: 0 }, createUvMapper(UV_MAPPER.UV));

    assert.strictEqual(readMaterials(writeW3dChunkTree(dropped!)).vertexMaterials[0].mapperArgs0, undefined);
    assert.strictEqual(readMaterials(writeW3dChunkTree(dropped!)).vertexMaterials[0].attributes, 0);
    assert.strictEqual(setW3dUvMapper(chunks, { ...TARGET, mesh: 'OTHER', stage: 0 }, createUvMapper(UV_MAPPER.UV)), undefined);
    assert.strictEqual(setW3dUvMapper(chunks, { ...TARGET, material: 3, stage: 0 }, createUvMapper(UV_MAPPER.UV)), undefined);
  });

  test('the material list gathers each material once, moving ones first, and a change reaches every draw of it', () => {
    const scene = parseW3d(buildMesh(0x00040400, 'UPerSec=1')).meshes[0];
    const stand = (surface: object) => ({ ...scene.draws[0], textured: true, surface: { ...scene.draws[0].surface, ...surface } });
    const meshes = [
      { name: 'STILL', container: 'UNIT', draws: [stand({ mappers: undefined })] },
      { name: 'BODY', container: 'UNIT', draws: [stand({}), stand({})] },
    ] as unknown as SceneMesh[];
    const listed = listMaterialMappers(meshes);

    assert.deepStrictEqual(listed.map((each) => [each.mesh, each.draws.length]), [['BODY', 2], ['STILL', 1]]);
    applyMaterialMapper(listed[0], 1, createUvMapper(UV_MAPPER.ROTATE, { speed: 1 }));
    assert.ok(listed[0].draws.every((draw) => draw.surface.mappers?.[1].type === UV_MAPPER.ROTATE));
    assert.strictEqual(listed[1].draws[0].surface.mappers, undefined);
  });
});
