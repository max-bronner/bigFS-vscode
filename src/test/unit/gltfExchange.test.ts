import * as assert from 'assert';
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { describeModelSave } from '../../features/modelBridge/describeModelSave';
import { copyModelSet, createWrittenFiles, prepareModelReturn, writeModelReturn } from '../../features/modelBridge/writeModelReturn';
import { prepareModelWork } from '../../features/modelBridge/prepareModelWork';
import type { GameViewModel } from '../../services/archives/gameViewModel';
import type { EntryLocator } from '../../services/entryLocator';
import type { Uri } from 'vscode';
import type { ModelReturnSession } from '../../features/modelBridge/writeModelReturn';
import { encodeTga } from '../../formats/texture/textureEncode';
import { decodeTga } from '../../formats/texture/textureTools';
import { encodePng } from '../../node/png';
import { watchSavedModels } from '../../node/watchSavedModels';
import { createGltfBuilder } from '../../formats/gltf/createGltfBuilder';
import type { GltfDocument, GltfFile } from '../../formats/gltf/gltfDocument';
import { readGltf } from '../../formats/gltf/readGltf';
import { readGltfAccessor } from '../../formats/gltf/readGltfAccessor';
import { parseW3dAnimations } from '../../formats/w3d/w3dAnimation';
import { writeW3dAnimation } from '../../formats/w3d/w3dAnimationEdit';
import { readW3dChunkTree, writeW3dChunkTree } from '../../formats/w3d/w3dChunkTree';
import type { W3dChunkNode } from '../../formats/w3d/w3dChunkTree';
import { parseW3d } from '../../formats/w3d/w3dTools';
import { createReturnMemory, gltfToW3d, prepareGltfReturn } from '../../game/modelExchange/gltfToW3d';
import { readGltfExchange } from '../../game/modelExchange/readGltfExchange';
import { compareExchangeMesh } from '../../game/modelExchange/compareExchangeMesh';
import { findNearestVertices } from '../../game/modelExchange/findNearestVertices';
import type { W3dOriginalSet } from '../../game/modelExchange/gltfToW3d';
import { w3dToGltf } from '../../game/modelExchange/w3dToGltf';
import { buildChunk, concatBytes, encodeFloats, encodeName, encodeUints, meshHeader } from './w3dSynth';

const pivotAt = (name: string, parent: number, translation: number[], rotation = [0, 0, 0, 1]) =>
  concatBytes(encodeName(name, 16), encodeUints(parent), encodeFloats(...translation, 0, 0, 0, ...rotation));

const triangles = (indices: number[]) =>
  concatBytes(
    ...Array.from({ length: indices.length / 3 }, (_value, at) =>
      concatBytes(encodeUints(indices[at * 3], indices[at * 3 + 1], indices[at * 3 + 2], 13), encodeFloats(0, 0, 1, 0)),
    ),
  );

const SQRT_HALF = Math.SQRT1_2;

const buildHierarchy = (name: string) =>
  buildChunk(
    0x100,
    concatBytes(
      buildChunk(0x101, concatBytes(encodeUints(0x00040001), encodeName(name, 16), encodeUints(3), encodeFloats(0, 0, 0))),
      buildChunk(
        0x102,
        concatBytes(
          pivotAt('ROOTTRANSFORM', 0xffffffff, [0, 0, 0]),
          pivotAt('ARM', 0, [0, 0, 10], [0, 0, SQRT_HALF, SQRT_HALF]),
          pivotAt('HAND', 1, [5, 0, 0]),
        ),
      ),
    ),
    true,
  );

const buildMaterials = (texture: string, uvs: number[]) =>
  concatBytes(
    buildChunk(0x028, encodeUints(1, 1, 1, 1)),
    buildChunk(
      0x02a,
      buildChunk(
        0x02b,
        concatBytes(
          buildChunk(0x02c, encodeName('Skin', 8)),
          buildChunk(0x02d, concatBytes(encodeUints(0), Uint8Array.of(255, 255, 255, 0, 200, 100, 50, 0, 0, 0, 0, 0, 0, 0, 0, 0), encodeFloats(1, 1, 0))),
        ),
        true,
      ),
      true,
    ),
    buildChunk(0x029, Uint8Array.of(3, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0)),
    buildChunk(0x030, buildChunk(0x031, buildChunk(0x032, encodeName(texture, texture.length + 1)), true), true),
    buildChunk(
      0x038,
      concatBytes(
        buildChunk(0x039, encodeUints(0)),
        buildChunk(0x03a, encodeUints(0)),
        buildChunk(0x048, concatBytes(buildChunk(0x049, encodeUints(0)), buildChunk(0x04a, encodeFloats(...uvs))), true),
      ),
      true,
    ),
  );

const QUAD = { positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], uvs: [0, 0, 1, 0, 1, 1, 0, 1], indices: [0, 1, 2, 0, 2, 3] };

const buildRigidMesh = (name: string, container: string) =>
  buildChunk(
    0x000,
    concatBytes(
      buildChunk(0x01f, meshHeader(name, container)),
      buildChunk(0x002, encodeFloats(...QUAD.positions)),
      buildChunk(0x003, encodeFloats(...QUAD.normals)),
      buildChunk(0x020, triangles(QUAD.indices)),
      buildChunk(0x022, encodeUints(0, 1, 2, 3)),
      buildMaterials('Quad.tga', QUAD.uvs),
      buildChunk(0x090, buildChunk(0x091, encodeUints(1, 2, 0, 0, 0, 0, 0, 0)), true),
    ),
    true,
  );

const buildSkinMesh = (container: string) => {
  const influences = concatBytes(
    ...[
      [1, 0, 100, 0],
      [1, 0, 100, 0],
      [1, 2, 50, 50],
      [2, 0, 100, 0],
    ].map((row) => {
      const bytes = new Uint8Array(8);
      const view = new DataView(bytes.buffer);

      row.forEach((value, at) => view.setUint16(at * 2, value, true));
      return bytes;
    }),
  );

  return buildChunk(
    0x000,
    concatBytes(
      buildChunk(0x01f, meshHeader('SKIN', container, 0x00020000)),
      buildChunk(0x002, encodeFloats(0, 0, 0, 1, 0, 0, 1, 1, 0, -4, 0, 0)),
      buildChunk(0x003, encodeFloats(...QUAD.normals)),
      buildChunk(0xc00, encodeFloats(0, 0, 0, 1, 0, 0, -4, 1, 0, -4, 0, 0)),
      buildChunk(0xc01, encodeFloats(...QUAD.normals)),
      buildChunk(0x020, triangles(QUAD.indices)),
      buildChunk(0x022, encodeUints(0, 1, 2, 3)),
      buildChunk(0x00e, influences),
      buildMaterials('Skin.tga', QUAD.uvs),
    ),
    true,
  );
};

const buildHlod = (container: string, hierarchy: string, subObjects: [string, number][]) =>
  buildChunk(
    0x700,
    concatBytes(
      buildChunk(0x701, concatBytes(encodeUints(0, 1), encodeName(container, 16), encodeName(hierarchy, 16))),
      buildChunk(
        0x702,
        concatBytes(
          buildChunk(0x703, concatBytes(encodeUints(subObjects.length), encodeFloats(0))),
          ...subObjects.map(([name, bone]) => buildChunk(0x704, concatBytes(encodeUints(bone), encodeName(name, 32)))),
        ),
        true,
      ),
    ),
    true,
  );

const toSource = (file: string, bytes: Uint8Array) => {
  const tree = readW3dChunkTree(bytes);

  assert.ok(!('error' in tree));
  return { file, chunks: tree.chunks };
};

const buildSet = (): W3dOriginalSet => {
  const model = concatBytes(
    buildHierarchy('UNIT_SKN'),
    buildRigidMesh('QUAD', 'UNIT_SKN'),
    buildSkinMesh('UNIT_SKN'),
    buildHlod('UNIT_SKN', 'UNIT_SKN', [
      ['UNIT_SKN.QUAD', 2],
      ['UNIT_SKN.SKIN', 0],
    ]),
  );
  const frames = 4;
  const all = new Uint8Array(frames).fill(1);
  const clip = writeW3dAnimation({
    name: 'UNIT_IDLA',
    hierarchyName: 'UNIT_SKN',
    frameCount: frames,
    frameRate: 15,
    channels: [
      { pivot: 1, kind: 'x', type: 0, values: Float32Array.of(0, 1, 2, 3), present: all },
      { pivot: 2, kind: 'rotation', type: 6, values: Float32Array.of(0, 0, 0, 1, 0, 0, 0.1, 0.995, 0, 0, 0.2, 0.98, 0, 0, 0.3, 0.954), present: all },
      { pivot: 2, kind: 'visibility', type: -1, values: Float32Array.of(1, 1, 0, 1), present: all },
    ],
  });

  return { model: toSource('unit_skn.w3d', model), clips: [toSource('unit_idla.w3d', clip)] };
};

const repack = (document: GltfDocument, binary: Uint8Array): Uint8Array => {
  const json = new TextEncoder().encode(JSON.stringify(document));
  const jsonLength = Math.ceil(json.length / 4) * 4;
  const binLength = Math.ceil(binary.length / 4) * 4;
  const out = new Uint8Array(12 + 8 + jsonLength + 8 + binLength);
  const view = new DataView(out.buffer);

  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, out.length, true);
  view.setUint32(12, jsonLength, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.fill(0x20, 20, 20 + jsonLength);
  out.set(json, 20);
  view.setUint32(20 + jsonLength, binLength, true);
  view.setUint32(24 + jsonLength, 0x004e4942, true);
  out.set(binary, 28 + jsonLength);
  return out;
};

const readBack = (glb: Uint8Array): GltfFile => {
  const read = readGltf(glb);

  assert.ok(!('error' in read), 'error' in read ? read.error : '');
  return { document: structuredClone(read.document), binary: Uint8Array.from(read.binary) };
};

const setFloat = (file: GltfFile, accessor: number, element: number, component: number, value: number) => {
  const { bufferView, byteOffset = 0, type } = file.document.accessors[accessor];
  const view = file.document.bufferViews[bufferView!];
  const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[type as 'VEC3'];

  new DataView(file.binary.buffer).setFloat32((view.byteOffset ?? 0) + byteOffset + (element * width + component) * 4, value, true);
};

const addFloatAccessor = (file: GltfFile, values: number[], type: 'SCALAR' | 'VEC2' | 'VEC3' | 'VEC4'): number => {
  const offset = Math.ceil(file.binary.length / 4) * 4;
  const binary = new Uint8Array(offset + values.length * 4);

  binary.set(file.binary);
  values.forEach((value, at) => new DataView(binary.buffer).setFloat32(offset + at * 4, value, true));
  file.binary = binary;
  file.document.buffers[0].byteLength = binary.length;
  file.document.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: values.length * 4 });
  const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[type];

  file.document.accessors.push({ bufferView: file.document.bufferViews.length - 1, componentType: 5126, count: values.length / width, type });
  return file.document.accessors.length - 1;
};

const findChanged = (result: ReturnType<typeof gltfToW3d>) => {
  assert.ok(!('error' in result), 'error' in result ? result.error : '');
  return result.files.filter((file) => file.isChanged).map((file) => file.file);
};

const findFile = (result: ReturnType<typeof gltfToW3d>, file: string) => {
  assert.ok(!('error' in result));
  return result.files.find((each) => each.file === file)!;
};

const findChild = (chunks: readonly W3dChunkNode[], id: number) => chunks.find((chunk) => chunk.id === id);

const createEditorStandIn = () => {
  const held = new Map<string, Uint8Array>();

  return {
    held,
    readCurrent: async (file: string) => (held.has(file) ? { content: held.get(file) } : undefined),
    keep: (planned: { write: { gamePath: string }; content: Uint8Array }[]) =>
      planned.forEach(({ write, content }) => held.set(path.posix.basename(write.gamePath), content)),
  };
};

suite('glTF exchange', () => {
  test('a GLB written by the builder reads back with its accessors', () => {
    const builder = createGltfBuilder('test');
    const positions = builder.addFloats([0, 1, 2, 3, 4, 5], 'VEC3', true);
    const indices = builder.addIntegers([0, 1, 0], 'SCALAR', 34963);
    const colors = builder.addNormalizedBytes([255, 0, 51, 255], 'VEC4');

    builder.document.nodes.push({ name: 'N', extras: { bigfs: 1 } });
    const read = readGltf(builder.writeGlb());

    assert.ok(!('error' in read));
    assert.deepStrictEqual(Array.from(readGltfAccessor(read, positions).values), [0, 1, 2, 3, 4, 5]);
    assert.deepStrictEqual(read.document.accessors[positions].max, [3, 4, 5]);
    assert.deepStrictEqual(Array.from(readGltfAccessor(read, indices).values), [0, 1, 0]);
    assert.deepStrictEqual(Array.from(readGltfAccessor(read, colors).values), [1, 0, 0.2, 1]);
    assert.deepStrictEqual(read.document.nodes[0], { name: 'N', extras: { bigfs: 1 } });
  });

  test('hostile GLB input fails with a message and never reads past the bytes', () => {
    const builder = createGltfBuilder('test');
    const accessor = builder.addFloats([1, 2, 3], 'VEC3');
    const good = builder.writeGlb();
    const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    assert.ok('error' in readGltf(good.subarray(0, 10)));
    const longChunk = Uint8Array.from(good);

    view(longChunk).setUint32(12, 0x7fffffff, true);
    assert.match((readGltf(longChunk) as { error: string }).error, /past the end/);
    const lying = Uint8Array.from(good);

    view(lying).setUint32(8, good.length + 100, true);
    assert.ok('error' in readGltf(lying));
    assert.match((readGltf(new TextEncoder().encode('[1,2]')) as { error: string }).error, /not an object/);
    assert.match((readGltf(new TextEncoder().encode('{"asset":{"version":"1.0"}}')) as { error: string }).error, /not 2.0/);
    assert.match(
      (readGltf(new TextEncoder().encode('{"asset":{"version":"2.0"},"nodes":5}')) as { error: string }).error,
      /nodes is not a list/,
    );
    assert.match(
      (readGltf(new TextEncoder().encode('{"asset":{"version":"2.0"},"extensionsRequired":["KHR_draco_mesh_compression"]}')) as { error: string }).error,
      /requires extensions/,
    );
    const file = readBack(good);

    file.document.accessors[accessor].count = 1_000_000_000;
    assert.throws(() => readGltfAccessor(file, accessor), /reads past its buffer view/);
    file.document.accessors[accessor].count = 1;
    file.document.bufferViews[0].byteLength = 1_000_000;
    assert.throws(() => readGltfAccessor(file, accessor), /outside the binary/);
    assert.throws(() => readGltfAccessor(file, 99), /does not exist/);
  });

  test('a returned file with a node cycle, a bad accessor or broken indices is refused with a message', () => {
    const set = buildSet();
    const exported = readBack(w3dToGltf(set.model, undefined, set.clips).glb);
    const cyclic = structuredClone(exported.document);

    cyclic.nodes[2].children = [...(cyclic.nodes[2].children ?? []), 0];
    assert.match((gltfToW3d(set, repack(cyclic, exported.binary)) as { error: string }).error, /two parents|cycle/);
    const lying = structuredClone(exported.document);

    lying.accessors[lying.meshes[0].primitives[0].attributes.POSITION].count = 1 << 30;
    assert.match((gltfToW3d(set, repack(lying, exported.binary)) as { error: string }).error, /past its buffer view|accessors hold more than/);
    const broken = structuredClone(exported.document);
    const indices = broken.meshes[0].primitives[0].indices!;

    setFloat({ document: broken, binary: exported.binary }, indices, 0, 0, 0);
    broken.accessors[indices].componentType = 5126;
    assert.ok('error' in gltfToW3d(set, repack(broken, exported.binary)));
    assert.ok('error' in gltfToW3d(set, new Uint8Array(3)));
  });

  test('primitives that repeat one accessor are read up to a bound on all vertices', function () {
    this.timeout(20_000);
    const set = buildSet();
    const builder = createGltfBuilder('test');
    const positions = builder.addFloats(new Float32Array(3000 * 3), 'VEC3');

    builder.document.meshes.push({ primitives: Array.from({ length: 1400 }, (_value, at) => ({ attributes: { POSITION: positions, [`_COPY${at}`]: positions } })) });
    builder.document.nodes.push({ name: 'MANY', mesh: 0 });
    assert.match((gltfToW3d(set, builder.writeGlb()) as { error: string }).error, /more than 4000000 vertices/);
  });

  test('accessors that all read one large view are read up to a total the file\'s bytes allow', () => {
    const set = buildSet();
    const file = readBack(w3dToGltf(set.model, undefined, set.clips).glb);
    const keys = 30_000;
    const big = addFloatAccessor(file, new Array(keys * 3).fill(0), 'VEC3');
    const view = file.document.accessors[big].bufferView;
    const animation = { name: 'MANY', channels: [] as { sampler: number; target: { node: number; path: 'translation' } }[], samplers: [] as { input: number; output: number }[] };

    for (let at = 0; at < 100; at++) {
      file.document.accessors.push({ bufferView: view, componentType: 5126, count: keys, type: 'SCALAR' });
      file.document.accessors.push({ bufferView: view, componentType: 5126, count: keys, type: 'VEC3' });
      animation.samplers.push({ input: file.document.accessors.length - 2, output: file.document.accessors.length - 1 });
      animation.channels.push({ sampler: at, target: { node: 0, path: 'translation' } });
    }
    file.document.animations.push(animation);
    assert.match((gltfToW3d(set, repack(file.document, file.binary)) as { error: string }).error, /accessors hold more than \d+ numbers/);
  });

  test('a rigid, skinned and animated set comes back byte for byte when nothing changed', () => {
    const set = buildSet();
    const exported = w3dToGltf(set.model, undefined, set.clips);
    const result = gltfToW3d(set, exported.glb);

    assert.deepStrictEqual(findChanged(result), []);
    assert.ok(!('error' in result));
    for (const file of result.files) {
      const original = [set.model, ...set.clips].find((each) => each.file === file.file)!;

      assert.deepStrictEqual(Buffer.from(file.bytes), Buffer.from(writeW3dChunkTree(original.chunks)));
    }
    const file = readBack(exported.glb);
    const armature = file.document.nodes.length;

    file.document.nodes.push({ name: 'Armature', children: file.document.scenes[0].nodes });
    file.document.scenes[0].nodes = [armature];
    assert.deepStrictEqual(findChanged(gltfToW3d(set, repack(file.document, file.binary))), []);
  });

  test('a moved vertex rebuilds only its mesh, keeping its materials from the original', () => {
    const set = buildSet();
    const file = readBack(w3dToGltf(set.model, undefined, set.clips).glb);
    const quad = file.document.meshes.findIndex((mesh) => mesh.name === 'QUAD');

    setFloat(file, file.document.meshes[quad].primitives[0].attributes.POSITION, 1, 0, 3);
    const result = gltfToW3d(set, repack(file.document, file.binary));

    assert.deepStrictEqual(findChanged(result), ['unit_skn.w3d']);
    const written = readW3dChunkTree(findFile(result, 'unit_skn.w3d').bytes);

    assert.ok(!('error' in written));
    const [quadBefore, skinBefore] = set.model.chunks.filter((chunk) => chunk.id === 0);
    const [quadAfter, skinAfter] = written.chunks.filter((chunk) => chunk.id === 0);

    assert.deepStrictEqual(skinAfter, skinBefore, 'the other mesh is copied');
    assert.ok(quadAfter.isContainer && quadBefore.isContainer);
    for (const id of [0x028, 0x02a, 0x029, 0x030]) {
      assert.deepStrictEqual(findChild(quadAfter.children, id), findChild(quadBefore.children, id), `chunk 0x${id.toString(16)} is the original's`);
    }
    const tree = findChild(quadAfter.children, 0x090);
    const treeHeader = tree?.isContainer ? findChild(tree.children, 0x091) : undefined;

    assert.ok(treeHeader && !treeHeader.isContainer, 'a box tree is built over the new triangles');
    assert.deepStrictEqual(Array.from(new Uint32Array(Uint8Array.from(treeHeader.payload).buffer).subarray(0, 2)), [1, 2], 'one leaf holding both triangles');
    const mesh = parseW3d(writeW3dChunkTree([quadAfter])).meshes[0];

    assert.deepStrictEqual(Array.from(mesh.positions.subarray(3, 6)), [3, 0, 0]);
    assert.strictEqual(mesh.texture, 'Quad.tga');
    assert.ok(!('error' in result) && result.findings.some((line) => /Mesh UNIT_SKN\.QUAD was rebuilt/.test(line) && /shade indices and box tree computed again/.test(line)));
  });

  test('a rebuilt mesh whose materials lived only in a prelit wrapper says it lost them', () => {
    const set = buildSet();
    const quadChunk = set.model.chunks.find((chunk) => chunk.id === 0)!;

    assert.ok(quadChunk.isContainer);
    const isMaterial = (id: number) => [0x028, 0x02a, 0x029, 0x030, 0x038].includes(id);

    quadChunk.children = [
      ...quadChunk.children.filter((child) => !isMaterial(child.id)),
      { id: 0x024, isContainer: true, children: quadChunk.children.filter((child) => isMaterial(child.id)) },
    ];
    const file = readBack(w3dToGltf(set.model, undefined, set.clips).glb);
    const quad = file.document.meshes.findIndex((mesh) => mesh.name === 'QUAD');

    setFloat(file, file.document.meshes[quad].primitives[0].attributes.POSITION, 1, 0, 3);
    const result = gltfToW3d(set, repack(file.document, file.binary));

    assert.ok(
      !('error' in result) && result.findings.some((line) => /Left out, as they describe the old vertices: PRELIT_VERTEX\. Its materials lived only in those prelit wrappers/.test(line)),
      !('error' in result) ? result.findings.join('\n') : '',
    );
  });

  test('a moved skin vertex is stored back in its bones\' space', () => {
    const set = buildSet();
    const file = readBack(w3dToGltf(set.model, undefined, set.clips).glb);
    const skin = file.document.meshes.findIndex((mesh) => mesh.name === 'SKIN');
    const position = file.document.meshes[skin].primitives[0].attributes.POSITION;
    const before = readGltfAccessor(file, position).values;

    setFloat(file, position, 0, 1, before[1] + 1);
    const result = gltfToW3d(set, repack(file.document, file.binary));
    const written = parseW3d(findFile(result, 'unit_skn.w3d').bytes).meshes.find((mesh) => mesh.name === 'SKIN')!;
    const original = parseW3d(writeW3dChunkTree(set.model.chunks)).meshes.find((mesh) => mesh.name === 'SKIN')!;

    assert.ok(Math.abs(written.positions[2] - (original.positions[2] + 1)) < 1e-5);
    assert.deepStrictEqual(Array.from(written.bones!), Array.from(original.bones!));
    assert.deepStrictEqual(Array.from(written.weights!), Array.from(original.weights!));
    assert.ok(written.secondPositions);
  });

  test('vertex colours painted on a mesh without them go into its first pass, and an added UV map is reported', () => {
    const set = buildSet();
    const file = readBack(w3dToGltf(set.model, undefined, set.clips).glb);
    const primitive = file.document.meshes.find((mesh) => mesh.name === 'QUAD')!.primitives[0];

    primitive.attributes.COLOR_0 = addFloatAccessor(file, new Array(16).fill(1), 'VEC4');
    assert.deepStrictEqual(findChanged(gltfToW3d(set, repack(file.document, file.binary))), []);
    primitive.attributes.COLOR_0 = addFloatAccessor(file, [1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1, 1, 1, 1, 1], 'VEC4');
    primitive.attributes.TEXCOORD_1 = addFloatAccessor(file, [0, 0, 1, 0, 1, 1, 0, 1], 'VEC2');
    const result = gltfToW3d(set, repack(file.document, file.binary));

    assert.deepStrictEqual(findChanged(result), ['unit_skn.w3d']);
    const quad = readW3dChunkTree(findFile(result, 'unit_skn.w3d').bytes);

    assert.ok(!('error' in quad));
    const pass = findChild((quad.chunks.find((chunk) => chunk.id === 0) as { children: W3dChunkNode[] }).children, 0x038);
    const colors = pass?.isContainer ? findChild(pass.children, 0x03b) : undefined;

    assert.ok(colors && !colors.isContainer, 'the first pass holds a DCG');
    assert.deepStrictEqual(Array.from(colors.payload.subarray(0, 8)), [255, 0, 0, 255, 0, 255, 0, 255]);
    assert.ok(!('error' in result) && result.findings.some((line) => /QUAD: the vertex colours made in the other program are written into its first pass/.test(line)));
    assert.ok(!('error' in result) && result.findings.some((line) => /QUAD: UV map 2 made in the other program is not kept/.test(line)));
  });

  test("a material made in the other program is reported as drawn with the mesh's first material", () => {
    const set = buildSet();
    const file = readBack(w3dToGltf(set.model, undefined, set.clips).glb);

    file.document.materials.push({ name: 'Gold' });
    file.document.meshes.find((mesh) => mesh.name === 'QUAD')!.primitives[0].material = file.document.materials.length - 1;
    const result = gltfToW3d(set, repack(file.document, file.binary));

    assert.deepStrictEqual(findChanged(result), ['unit_skn.w3d']);
    assert.ok(
      !('error' in result) && result.findings.some((line) => line.startsWith("Mesh UNIT_SKN.QUAD: triangles with material Gold, made in the other program, use the mesh's first material QUAD-Quad;")),
      !('error' in result) ? result.findings.join('\n') : '',
    );
  });

  test('every vertex of a large moved mesh finds its nearest original, none left on vertex 0', () => {
    let seed = 7;
    const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 100;
    const original = Float64Array.from({ length: 90_000 }, random);
    const moved = original.map((value, at) => value + (at % 7) * 1e-3);
    const { found, unsearched } = findNearestVertices(moved, original);

    assert.strictEqual(unsearched, 0);
    for (let vertex = 0; vertex < 30_000; vertex += 101) {
      let best = 0;
      let bestDistance = Infinity;

      for (let other = 0; other < 30_000; other++) {
        const distance =
          (moved[vertex * 3] - original[other * 3]) ** 2 +
          (moved[vertex * 3 + 1] - original[other * 3 + 1]) ** 2 +
          (moved[vertex * 3 + 2] - original[other * 3 + 2]) ** 2;

        if (distance < bestDistance) {
          bestDistance = distance;
          best = other;
        }
      }
      assert.strictEqual(found[vertex], best, `vertex ${vertex}`);
    }
    assert.deepStrictEqual(Array.from(findNearestVertices([1, 1, 1, 5, 5, 5], [5, 5, 5, 1, 1, 1, 1, 1, 1]).found), [1, 0]);
    assert.deepStrictEqual(Array.from(findNearestVertices([1, 1, 1], [NaN, 0, 0]).found), [0]);
  });

  test('a turned normal keeps the original mesh and says so, while most of a mesh turned is an edit', () => {
    const set = buildSet();
    const exported = readBack(w3dToGltf(set.model, undefined, set.clips).glb);
    const turn = (vertices: number[]) => {
      const file = { document: structuredClone(exported.document), binary: Uint8Array.from(exported.binary) };
      const normal = file.document.meshes.find((mesh) => mesh.name === 'QUAD')!.primitives[0].attributes.NORMAL;

      vertices.forEach((vertex) => [0.6, 0.8, 0].forEach((value, axis) => setFloat(file, normal, vertex, axis, value)));
      return gltfToW3d(set, repack(file.document, file.binary));
    };
    const one = turn([1]);

    assert.deepStrictEqual(findChanged(one), []);
    assert.ok(!('error' in one) && one.findings.includes("Mesh UNIT_SKN.QUAD: 1 corner normal differs, as few as the other program recomputes itself; the original's are kept."));
    const all = turn([0, 1, 2, 3]);

    assert.deepStrictEqual(findChanged(all), ['unit_skn.w3d']);
    const quad = parseW3d(findFile(all, 'unit_skn.w3d').bytes).meshes.find((mesh) => mesh.name === 'QUAD')!;

    assert.ok(Math.abs(quad.normals![0] - 0.6) < 1e-3 || Math.abs(quad.normals![1] - 0.6) < 1e-3, `the new normals are written: ${Array.from(quad.normals!.subarray(0, 3))}`);
  });

  test('root motion made in the other program is not written, as the game never animates pivot 0, and says so', () => {
    const set = buildSet();
    const file = readBack(w3dToGltf(set.model, undefined, set.clips).glb);
    const animation = file.document.animations[0];
    const times = animation.samplers[0].input;

    animation.samplers.push({ input: times, output: addFloatAccessor(file, [0, 0, 0, 2, 0, 0, 4, 0, 0, 6, 0, 0], 'VEC3') });
    animation.channels.push({ sampler: animation.samplers.length - 1, target: { node: 0, path: 'translation' } });
    const rootOnly = gltfToW3d(set, repack(file.document, file.binary));

    assert.deepStrictEqual(findChanged(rootOnly), [], 'the clip is untouched');
    assert.ok(!('error' in rootOnly) && rootOnly.findings.some((line) => /Clip UNIT_IDLA: ROOTTRANSFORM moves in the other program; the game never plays motion of the whole model/.test(line)));
    const arm = file.document.nodes.findIndex((node) => node.name === 'ARM');
    const armTrack = animation.channels.find((channel) => channel.target.node === arm && channel.target.path === 'translation')!;
    const armValues = readGltfAccessor(file, animation.samplers[armTrack.sampler].output).values;

    animation.samplers.push({ input: times, output: addFloatAccessor(file, Array.from(armValues, (value, at) => (at % 3 === 1 ? value + 1 : value)), 'VEC3') });
    armTrack.sampler = animation.samplers.length - 1;
    const result = gltfToW3d(set, repack(file.document, file.binary));

    assert.deepStrictEqual(findChanged(result), ['unit_idla.w3d']);
    const [clip] = parseW3dAnimations(findFile(result, 'unit_idla.w3d').bytes);

    assert.ok(!clip.channels.some((each) => each.pivot === 0), 'the root has no channel');
    assert.ok(clip.channels.some((each) => each.pivot === 1 && each.kind === 'z'));
  });

  test('vertex colours go into glTF as linear values, which a program shows as the game draws them, and come back to the byte', () => {
    const set = buildSet();
    const quadChunk = set.model.chunks.find((chunk) => chunk.id === 0) as { children: W3dChunkNode[] };
    const pass = findChild(quadChunk.children, 0x038) as { children: W3dChunkNode[] };
    const dcg = Uint8Array.of(10, 10, 10, 255, 64, 64, 64, 255, 128, 128, 128, 255, 200, 200, 200, 128);

    pass.children.splice(2, 0, { id: 0x03b, isContainer: false, payload: dcg });
    const exported = w3dToGltf(set.model, undefined, set.clips);
    const file = readBack(exported.glb);
    const primitive = file.document.meshes.find((mesh) => mesh.name === 'QUAD')!.primitives[0];
    const colors = readGltfAccessor(file, primitive.attributes.COLOR_0).values;

    assert.ok(Math.abs(colors[8] - 0.2158605) < 1e-5, `linear: ${colors[8]}`);
    assert.ok(Math.abs(colors[15] - 128 / 255) < 1e-6, 'alpha stays as it is');
    assert.deepStrictEqual(findChanged(gltfToW3d(set, exported.glb)), [], 'every byte comes back as it was');
  });

  test('an image URI with a broken % escape is read as written and said, not a refused return', () => {
    const set = buildSet();
    const file = readBack(w3dToGltf(set.model, undefined, set.clips, (texture) => (texture.toLowerCase() === 'quad.tga' ? 'quad.png' : undefined)).glb);
    const image = file.document.images.find((each) => each.uri === 'quad.png')!;

    image.uri = 'quad%zz.png';
    const result = gltfToW3d(set, repack(file.document, file.binary));

    assert.ok(!('error' in result), 'error' in result ? result.error : '');
    assert.ok(result.findings.includes('The image URI quad%zz.png holds a % that escapes nothing; it is read as written'));
  });

  test('a mesh whose UVs hold NaN, as a retail house does, compares the same with itself', () => {
    const mesh = {
      positions: QUAD.positions,
      normals: QUAD.normals,
      texcoords: [[0, 0, NaN, NaN, 1, 1, 0, 1]],
      indices: QUAD.indices,
      triangleKeys: ['a', 'a'],
    };

    assert.strictEqual(compareExchangeMesh(mesh, structuredClone(mesh)).isSame, true);
    assert.strictEqual(compareExchangeMesh(mesh, { ...mesh, texcoords: [[0, 0, 0.5, NaN, 1, 1, 0, 1]] }).isSame, false);
  });

  test('an animation far longer than the clips is refused with a message, not sampled', () => {
    const set = buildSet();
    const file = readBack(w3dToGltf(set.model, undefined, set.clips).glb);
    const animation = file.document.animations[0];

    animation.samplers.push({ input: addFloatAccessor(file, [0, 10_000], 'SCALAR'), output: addFloatAccessor(file, [0, 0, 0, 1, 1, 1], 'VEC3') });
    animation.channels.push({ sampler: animation.samplers.length - 1, target: { node: 1, path: 'translation' } });
    const result = gltfToW3d(set, repack(file.document, file.binary));

    assert.ok('error' in result, 'the return is refused');
    assert.match(result.error, /UNIT_IDLA runs 10000 seconds, far longer than any clip of the model/);
  });

  test('a long chain of nodes keyed far apart is refused by the reader before it samples', () => {
    const builder = createGltfBuilder('long');

    for (let node = 0; node < 200; node++) {
      builder.document.nodes.push({ name: `N${node}`, extras: { bigfsPivot: node }, ...(node + 1 < 200 ? { children: [node + 1] } : {}) });
    }
    const input = builder.addFloats([0, 1000], 'SCALAR', true);
    const output = builder.addFloats([0, 0, 0, 1, 1, 1], 'VEC3');

    builder.document.animations.push({ name: 'LONG', samplers: [{ input, output }], channels: [{ sampler: 0, target: { node: 1, path: 'translation' } }] });
    builder.document.scenes.push({ nodes: [0] });
    const read = readGltf(builder.writeGlb());

    assert.ok(!('error' in read));
    assert.throws(() => readGltfExchange(read, 30), /more than 2000000 poses in all/);
    assert.throws(() => readGltfExchange(read, 30, { maxFrames: 1000 }), /LONG runs 1000 seconds/);
  });

  test("a mesh's own scale and a mirroring scale above it are applied to its vertices, and a bone's scale is reported", () => {
    const set = buildSet();
    const file = readBack(w3dToGltf(set.model, undefined, set.clips).glb);
    const quadNode = file.document.nodes.findIndex((node) => node.mesh !== undefined && file.document.meshes[node.mesh].name === 'QUAD');

    file.document.nodes[quadNode].scale = [2, 2, 2];
    const doubled = gltfToW3d(set, repack(file.document, file.binary));

    assert.deepStrictEqual(findChanged(doubled), ['unit_skn.w3d']);
    const quad = parseW3d(findFile(doubled, 'unit_skn.w3d').bytes).meshes.find((mesh) => mesh.name === 'QUAD')!;

    assert.deepStrictEqual(Array.from(quad.positions.subarray(6, 9)).map(Math.round), [2, 2, 0]);
    file.document.nodes[quadNode].scale = [-1, 1, 1];
    const mirrored = parseW3d(findFile(gltfToW3d(set, repack(file.document, file.binary)), 'unit_skn.w3d').bytes).meshes.find((mesh) => mesh.name === 'QUAD')!;

    assert.deepStrictEqual(Array.from(mirrored.positions.subarray(3, 6)).map((value) => Math.round(value) || 0), [-1, 0, 0]);
    assert.deepStrictEqual(Array.from(mirrored.normals!.subarray(0, 3)).map((value) => Math.round(value) || 0), [0, 0, 1]);
    assert.deepStrictEqual(Array.from(mirrored.indices.subarray(0, 3)), [0, 2, 1]);
    file.document.nodes[quadNode].scale = undefined;
    file.document.nodes[2].scale = [3, 3, 3];
    const boneScaled = gltfToW3d(set, repack(file.document, file.binary));

    assert.ok(!('error' in boneScaled) && boneScaled.findings.includes('HAND is scaled in the other program; W3D bones never scale, so the scale is not kept'));
  });

  test('a vertex weighted to three bones keeps two and says so', () => {
    const set = buildSet();
    const file = readBack(w3dToGltf(set.model, undefined, set.clips).glb);
    const weights = file.document.meshes.find((mesh) => mesh.name === 'SKIN')!.primitives[0].attributes.WEIGHTS_0;

    [0.4, 0.4, 0.2].forEach((weight, slot) => setFloat(file, weights, 2, slot, weight));
    const result = gltfToW3d(set, repack(file.document, file.binary));

    assert.ok(!('error' in result) && result.findings.includes('Mesh UNIT_SKN.SKIN: 1 vertex is weighted to more than two bones; W3D keeps the two that weigh most.'));
    const skin = parseW3d(findFile(result, 'unit_skn.w3d').bytes).meshes.find((mesh) => mesh.name === 'SKIN')!;

    assert.deepStrictEqual([skin.bones![4], skin.bones![5]], [1, 2]);
  });

  test('a renamed bone rebuilds the hierarchy with the new name and nothing else', () => {
    const set = buildSet();
    const file = readBack(w3dToGltf(set.model, undefined, set.clips).glb);

    file.document.nodes[2].name = 'PALM';
    const result = gltfToW3d(set, repack(file.document, file.binary));

    assert.deepStrictEqual(findChanged(result), ['unit_skn.w3d']);
    const before = parseW3d(writeW3dChunkTree(set.model.chunks));
    const after = parseW3d(findFile(result, 'unit_skn.w3d').bytes);

    assert.deepStrictEqual(after.hierarchy!.pivots.map((pivot) => pivot.name), ['ROOTTRANSFORM', 'ARM', 'PALM']);
    assert.deepStrictEqual(
      after.hierarchy!.pivots.map(({ translation, rotation, parent }) => ({ translation, rotation, parent })),
      before.hierarchy!.pivots.map(({ translation, rotation, parent }) => ({ translation, rotation, parent })),
    );
    assert.deepStrictEqual(after.meshes.map((mesh) => mesh.positions), before.meshes.map((mesh) => mesh.positions));
    assert.ok(!('error' in result) && result.findings.includes('Bone HAND was renamed to PALM.'));
  });

  test('a changed clip is written uncompressed with its visibility kept, and the model stays untouched', () => {
    const set = buildSet();
    const file = readBack(w3dToGltf(set.model, undefined, set.clips).glb);
    const animation = file.document.animations[0];
    const channel = animation.channels.find((each) => each.target.node === 1 && each.target.path === 'translation')!;

    const output = animation.samplers[channel.sampler].output;

    setFloat(file, output, 2, 2, readGltfAccessor(file, output).values[8] - 5);
    const result = gltfToW3d(set, repack(file.document, file.binary));

    assert.deepStrictEqual(findChanged(result), ['unit_idla.w3d']);
    const [clip] = parseW3dAnimations(findFile(result, 'unit_idla.w3d').bytes);
    const x = clip.channels.find((each) => each.pivot === 1 && each.kind === 'x')!;
    const visibility = clip.channels.find((each) => each.kind === 'visibility')!;

    assert.ok(Math.abs(x.values[2] - 7) < 1e-4, `frame 2 is at ${x.values[2]}`);
    assert.ok(Math.abs(x.values[3] - 3) < 1e-4);
    assert.deepStrictEqual(Array.from(visibility.values), [1, 1, 0, 1]);
    assert.strictEqual(clip.playsWholeFrames, true);
  });

  test('two clips of one name pair with their own files, and a new clip never takes a file of the set or the game', () => {
    const set = buildSet();
    const frames = 3;
    const all = new Uint8Array(frames).fill(1);
    const sameName = (offset: number) =>
      writeW3dAnimation({
        name: 'UNIT_TNTSV1',
        hierarchyName: 'UNIT_SKN',
        frameCount: frames,
        frameRate: 15,
        channels: [{ pivot: 1, kind: 'x', type: 0, values: Float32Array.of(offset, offset + 1, offset + 2), present: all }],
      });

    set.clips.push(toSource('unit_tntsv1_t2.w3d', sameName(5)), toSource('unit_tntsv1.w3d', sameName(0)));
    const exported = w3dToGltf(set.model, undefined, set.clips);

    assert.deepStrictEqual(
      exported.sidecar.clips.map((clip) => clip.animation),
      ['UNIT_IDLA', 'UNIT_TNTSV1 [unit_tntsv1_t2]', 'UNIT_TNTSV1 [unit_tntsv1]'],
    );
    assert.deepStrictEqual(findChanged(gltfToW3d(set, exported.glb)), [], 'nothing changed, nothing is written');
    const file = readBack(exported.glb);
    const copy = structuredClone(file.document.animations[2]);

    copy.name = 'UNIT_TNTSV1.001';
    file.document.animations.push(copy);
    const result = gltfToW3d(set, repack(file.document, file.binary), undefined, { takenFiles: new Set(['unit_tntsv1_2.w3d']) });

    assert.ok(!('error' in result));
    assert.deepStrictEqual(findChanged(result), ['unit_tntsv1_3.w3d']);
    assert.deepStrictEqual(new Set(result.files.map((each) => each.file)).size, result.files.length, 'no two files share a name');
    assert.ok(result.findings.some((line) => /UNIT_TNTSV1\.001 is new: written uncompressed into unit_tntsv1_3\.w3d as UNIT_TNTSV1_3/.test(line)));
  });

  test('a bone a program turned to suit itself is turned back, its rest and keys alike', () => {
    const set = buildSet();
    const file = readBack(w3dToGltf(set.model, undefined, set.clips).glb);
    const turn = [SQRT_HALF, 0, 0, SQRT_HALF];
    const multiply = (a: number[], b: number[]) => [
      a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
      a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
      a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
      a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    ];
    const inverse = [-SQRT_HALF, 0, 0, SQRT_HALF];
    const rotate = (q: number[], v: number[]) => multiply(multiply(q, [...v, 0]), [-q[0], -q[1], -q[2], q[3]]).slice(0, 3);
    const arm = file.document.nodes[1];
    const hand = file.document.nodes[2];

    arm.rotation = multiply(arm.rotation!, turn);
    hand.translation = rotate(inverse, hand.translation!);
    hand.rotation = multiply(inverse, hand.rotation!);
    for (const channel of file.document.animations[0].channels.filter((each) => each.target.node === 1 && each.target.path === 'rotation')) {
      const output = file.document.animations[0].samplers[channel.sampler].output;
      const values = readGltfAccessor(file, output).values;

      for (let key = 0; key < values.length / 4; key++) {
        multiply(Array.from(values.subarray(key * 4, key * 4 + 4)), turn).forEach((value, axis) => setFloat(file, output, key, axis, value));
      }
    }
    for (const channel of file.document.animations[0].channels.filter((each) => each.target.node === 2)) {
      const output = file.document.animations[0].samplers[channel.sampler].output;
      const values = readGltfAccessor(file, output).values;
      const width = channel.target.path === 'rotation' ? 4 : 3;

      for (let key = 0; key < values.length / width; key++) {
        const value = Array.from(values.subarray(key * width, key * width + width));

        (width === 4 ? multiply(inverse, value) : rotate(inverse, value)).forEach((each, axis) => setFloat(file, output, key, axis, each));
      }
    }
    const quadNode = file.document.nodes.findIndex((node) => node.name === 'QUAD');

    assert.ok(hand.children?.includes(quadNode));
    assert.deepStrictEqual(findChanged(gltfToW3d(set, repack(file.document, file.binary))), []);
  });

  test('a rigid mesh skinned in the other program is written as a skin, and a skin made rigid as a rigid mesh', () => {
    const set = buildSet();
    const exported = readBack(w3dToGltf(set.model, undefined, set.clips).glb);
    const readHeader = (bytes: Uint8Array, name: string) => {
      const tree = readW3dChunkTree(bytes);

      assert.ok(!('error' in tree));
      const mesh = tree.chunks.find((chunk) => chunk.id === 0 && parseW3d(writeW3dChunkTree([chunk])).meshes[0].name === name) as { children: W3dChunkNode[] };
      const header = findChild(mesh.children, 0x01f) as { payload: Uint8Array };
      const view = new DataView(header.payload.buffer, header.payload.byteOffset);

      return { attributes: view.getUint32(4, true), channels: view.getUint32(68, true), ids: mesh.children.map((child) => child.id) };
    };

    const toSkin = { document: structuredClone(exported.document), binary: Uint8Array.from(exported.binary) };
    const quadNode = toSkin.document.nodes.findIndex((node) => node.mesh !== undefined && toSkin.document.meshes[node.mesh].name === 'QUAD');
    const skinNode = toSkin.document.nodes.find((node) => node.skin !== undefined)!;
    const arm = toSkin.document.skins[skinNode.skin!].joints.indexOf(toSkin.document.nodes.findIndex((node) => node.name === 'ARM'));
    const quadPrimitive = toSkin.document.meshes[toSkin.document.nodes[quadNode].mesh!].primitives[0];

    quadPrimitive.attributes.JOINTS_0 = addFloatAccessor(toSkin, new Array(4).fill([arm, 0, 0, 0]).flat(), 'VEC4');
    toSkin.document.accessors[quadPrimitive.attributes.JOINTS_0].componentType = 5126;
    quadPrimitive.attributes.WEIGHTS_0 = addFloatAccessor(toSkin, new Array(4).fill([1, 0, 0, 0]).flat(), 'VEC4');
    toSkin.document.nodes[quadNode].skin = skinNode.skin;
    const skinned = gltfToW3d(set, repack(toSkin.document, toSkin.binary));
    const skinnedBytes = findFile(skinned, 'unit_skn.w3d').bytes;
    const quad = readHeader(skinnedBytes, 'QUAD');
    const quadMesh = parseW3d(skinnedBytes).meshes.find((mesh) => mesh.name === 'QUAD')!;

    assert.strictEqual(quad.attributes & 0x00ff0000, 0x00020000, 'the header says skin');
    assert.strictEqual(quad.channels & 16, 16, 'the header has the bone channel');
    assert.ok(quad.ids.includes(0x00e), 'it holds influences');
    assert.deepStrictEqual(Array.from(quadMesh.bones!.filter((_bone, at) => at % 2 === 0)), [1, 1, 1, 1]);
    assert.ok(parseW3d(skinnedBytes).hlod!.subObjects.some((each) => each.name === 'UNIT_SKN.QUAD' && each.bone === 0));
    assert.ok(!('error' in skinned) && skinned.findings.includes('Mesh UNIT_SKN.QUAD was rigid and is now skinned to its bones: written as a skin, with its bone influences.'));

    const toRigid = { document: structuredClone(exported.document), binary: Uint8Array.from(exported.binary) };
    const rigidNode = toRigid.document.nodes.find((node) => node.skin !== undefined)!;

    delete rigidNode.skin;
    const rigid = gltfToW3d(set, repack(toRigid.document, toRigid.binary));
    const skin = readHeader(findFile(rigid, 'unit_skn.w3d').bytes, 'SKIN');

    assert.strictEqual(skin.attributes & 0x00ff0000, 0, 'the header says rigid');
    assert.strictEqual(skin.channels & 16, 0);
    assert.ok(!skin.ids.includes(0x00e) && !skin.ids.includes(0xc00) && !skin.ids.includes(0xc01), 'no influences or second-bone arrays');
    assert.ok(!('error' in rigid) && rigid.findings.some((line) => line.startsWith('Mesh UNIT_SKN.SKIN was skinned and is now rigid: written as a rigid mesh riding on bone ROOTTRANSFORM')));
  });

  test('a new mesh is written with a plain material and added to the HLOD', () => {
    const set = buildSet();
    const file = readBack(w3dToGltf(set.model, undefined, set.clips).glb);
    const quad = file.document.nodes.findIndex((node) => node.name === 'QUAD');

    file.document.meshes.push(structuredClone(file.document.meshes[file.document.nodes[quad].mesh!]));
    file.document.nodes.push({ name: 'Shield', mesh: file.document.meshes.length - 1 });
    file.document.nodes[2].children = [...(file.document.nodes[2].children ?? []), file.document.nodes.length - 1];
    const result = gltfToW3d(set, repack(file.document, file.binary));
    const after = parseW3d(findFile(result, 'unit_skn.w3d').bytes);

    assert.ok(after.meshes.some((mesh) => mesh.name === 'SHIELD' && mesh.positions.length === 12));
    assert.ok(after.hlod!.subObjects.some((each) => each.name === 'UNIT_SKN.SHIELD' && each.bone === 2));
    assert.ok(!('error' in result) && result.findings.some((line) => /Mesh Shield is new/.test(line)));
  });

  test('a glTF file saved with its buffer beside it is read, and a buffer elsewhere is refused', async () => {
    const set = buildSet();
    const exported = w3dToGltf(set.model, undefined, set.clips);
    const file = readBack(exported.glb);
    const quad = file.document.meshes.findIndex((mesh) => mesh.name === 'QUAD');
    const work = await mkdtemp(path.join(os.tmpdir(), 'bigfs-gltf-separate-'));
    const writes: string[] = [];
    const editor = createEditorStandIn();
    const session: ModelReturnSession = {
      work: {
        set: { model: 'unit_skn.w3d', hasOwnSkeleton: true, clips: [], siblings: [], textures: [], missingTextures: [] },
        work,
        out: work,
        glb: path.join(work, 'unit_skn.glb'),
        sidecarPath: path.join(work, 'unit_skn.bigfs.json'),
        sidecar: exported.sidecar,
        exported,
        files: [{ file: 'unit_skn.w3d', gamePath: 'art/w3d/un/unit_skn.w3d', role: 'model', bytes: writeW3dChunkTree(set.model.chunks) }],
        originals: set,
        nameImage: () => undefined,
        notes: [],
        gameFiles: new Set(),
      },
      target: { kind: 'folder', folder: path.join(work, 'mod') },
      contextNames: [],
      readCurrent: editor.readCurrent,
      write: async (planned) => void (editor.keep(planned), writes.push(...planned.map(({ write }) => write.gamePath))),
      hasFile: async () => true,
    };

    setFloat(file, file.document.meshes[quad].primitives[0].attributes.POSITION, 1, 0, 3);
    try {
      await writeFile(path.join(work, 'model.bin'), file.binary);
      await writeFile(path.join(work, 'model.gltf'), JSON.stringify({ ...file.document, buffers: [{ uri: 'model.bin', byteLength: file.binary.length }] }));
      const result = await writeModelReturn(path.join(work, 'model.gltf'), 1, session);

      assert.strictEqual(result.refusal, undefined);
      assert.deepStrictEqual(writes, ['art/w3d/un/unit_skn.w3d']);
      await writeFile(path.join(work, 'away.gltf'), JSON.stringify({ ...file.document, buffers: [{ uri: '..%2Fmodel.bin', byteLength: file.binary.length }] }));
      assert.match((await writeModelReturn(path.join(work, 'away.gltf'), 2, session)).refusal ?? '', /buffer \.\.%2Fmodel\.bin cannot be read/);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });

  test('an edited texture comes back in its original format, and an unchanged model writes no W3D', async () => {
    const set = buildSet();
    const exported = w3dToGltf(set.model, undefined, set.clips, (texture) => (texture.toLowerCase() === 'quad.tga' ? 'quad.png' : undefined));
    const work = await mkdtemp(path.join(os.tmpdir(), 'bigfs-gltf-texture-'));
    const image = { width: 2, height: 1, pixels: Uint8Array.of(10, 20, 30, 255, 40, 50, 60, 255) };
    const original = encodeTga(image, false);
    const png = encodePng(image);
    const writes: { path: string; content: Uint8Array }[] = [];

    try {
      await writeFile(path.join(work, 'quad.png'), encodePng({ ...image, pixels: Uint8Array.of(200, 20, 30, 255, 40, 50, 60, 255) }));
      await writeFile(path.join(work, 'returned.glb'), exported.glb);
      const files = [
        { file: 'unit_skn.w3d', gamePath: 'art/w3d/un/unit_skn.w3d', role: 'model' as const, bytes: writeW3dChunkTree(set.model.chunks) },
        { file: 'unit_idla.w3d', gamePath: 'art/w3d/un/unit_idla.w3d', role: 'clip' as const, bytes: writeW3dChunkTree(set.clips[0].chunks) },
        { file: 'quad.tga', gamePath: 'art/textures/quad.tga', role: 'texture' as const, bytes: original, image: { name: 'quad.png', bytes: png } },
      ];
      const editor = createEditorStandIn();
      const session: ModelReturnSession = {
        work: {
          set: { model: 'unit_skn.w3d', hasOwnSkeleton: true, clips: [], siblings: [], textures: [], missingTextures: [] },
          work,
          out: work,
          glb: path.join(work, 'unit_skn.glb'),
          sidecarPath: path.join(work, 'unit_skn.bigfs.json'),
          sidecar: exported.sidecar,
          exported,
          files,
          originals: set,
          nameImage: (texture) => (texture.toLowerCase() === 'quad.tga' ? 'quad.png' : undefined),
          notes: [],
          gameFiles: new Set(),
        },
        target: { kind: 'folder', folder: path.join(work, 'mod') },
        contextNames: [],
        readCurrent: editor.readCurrent,
        write: async (planned) => void (editor.keep(planned), writes.push(...planned.map(({ write, content }) => ({ path: write.gamePath, content })))),
        hasFile: async () => true,
      };
      const result = await writeModelReturn(path.join(work, 'returned.glb'), 1, session);

      assert.strictEqual(result.refusal, undefined);
      assert.deepStrictEqual(writes.map((write) => write.path), ['art/textures/quad.tga']);
      const decoded = decodeTga(writes[0].content);

      assert.strictEqual(decoded.hasAlpha, false);
      assert.deepStrictEqual(Array.from(decoded.levels[0].pixels.subarray(0, 4)), [200, 20, 30, 255]);
      assert.match(result.report, /2 file\(s\) came back as they were/);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });

  const createTextureSession = async (held: readonly string[]) => {
    const set = buildSet();
    const nameImage = (texture: string) => (texture.toLowerCase() === 'quad.tga' ? 'quad.png' : undefined);
    const exported = w3dToGltf(set.model, undefined, set.clips, nameImage);
    const work = await mkdtemp(path.join(os.tmpdir(), 'bigfs-gltf-copy-'));
    const image = { width: 1, height: 1, pixels: Uint8Array.of(10, 20, 30, 255) };
    const writes: { path: string; content: Uint8Array }[] = [];
    const files = [
      { file: 'unit_skn.w3d', gamePath: 'art/w3d/un/unit_skn.w3d', role: 'model' as const, bytes: writeW3dChunkTree(set.model.chunks) },
      { file: 'unit_idla.w3d', gamePath: 'art/w3d/un/unit_idla.w3d', role: 'clip' as const, bytes: writeW3dChunkTree(set.clips[0].chunks) },
      {
        file: 'quad.tga',
        gamePath: 'art/compiledtextures/qu/quad.tga',
        role: 'texture' as const,
        bytes: encodeTga(image, false),
        image: { name: 'quad.png', bytes: encodePng(image) },
      },
    ];

    await writeFile(path.join(work, 'quad.png'), encodePng(image));
    const editor = createEditorStandIn();
    const session: ModelReturnSession = {
      work: {
        set: { model: 'unit_skn.w3d', hasOwnSkeleton: true, clips: [], siblings: [], textures: [], missingTextures: [] },
        work,
        out: work,
        glb: path.join(work, 'unit_skn.glb'),
        sidecarPath: path.join(work, 'unit_skn.bigfs.json'),
        sidecar: exported.sidecar,
        exported,
        files,
        originals: set,
        nameImage,
        notes: [],
        gameFiles: new Set(),
      },
      target: { kind: 'folder', folder: path.join(work, 'mod') },
      contextNames: [],
      readCurrent: editor.readCurrent,
      write: async (planned) => void (editor.keep(planned), writes.push(...planned.map(({ write, content }) => ({ path: write.gamePath, content })))),
      hasFile: async (gamePath) => held.includes(gamePath),
    };

    return { session, exported, files, writes, work, editor };
  };

  test('a model put back as it was after its editor saved and closed is written again, over what the mod holds', async () => {
    const { session, exported, files, writes, work } = await createTextureSession(['art/compiledtextures/qu/quad.tga']);
    const moved = readBack(exported.glb);
    const quad = moved.document.meshes.findIndex((mesh) => mesh.name === 'QUAD');

    setFloat(moved, moved.document.meshes[quad].primitives[0].attributes.POSITION, 1, 0, 3);
    try {
      await writeFile(path.join(work, 'moved.glb'), repack(moved.document, moved.binary));
      await writeModelReturn(path.join(work, 'moved.glb'), 1, session);
      const edited = writes.find((write) => write.path === 'art/w3d/un/unit_skn.w3d')!.content;
      const closed = createWrittenFiles(
        () => undefined,
        async (gamePath) => (gamePath === 'art/w3d/un/unit_skn.w3d' ? edited : undefined),
      );

      closed.markWritten('unit_skn.w3d');
      writes.length = 0;
      await writeFile(path.join(work, 'back.glb'), exported.glb);
      const back = await writeModelReturn(path.join(work, 'back.glb'), 2, { ...session, readCurrent: closed.readCurrent });

      assert.strictEqual(back.refusal, undefined);
      assert.deepStrictEqual(writes.map((write) => write.path), ['art/w3d/un/unit_skn.w3d']);
      assert.deepStrictEqual(Buffer.from(writes[0].content), Buffer.from(files[0].bytes), 'the model is as the game has it again');
      writes.length = 0;
      await writeModelReturn(path.join(work, 'back.glb'), 3, { ...session, readCurrent: createWrittenFiles(() => undefined, async () => edited).readCurrent });
      assert.deepStrictEqual(writes, []);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });

  test('a texture painted the same again is not encoded again', async () => {
    const { session, exported, writes, work, editor } = await createTextureSession([]);

    try {
      await writeFile(path.join(work, 'quad.png'), encodePng({ width: 1, height: 1, pixels: Uint8Array.of(200, 0, 0, 255) }));
      await writeFile(path.join(work, 'returned.glb'), exported.glb);
      await writeModelReturn(path.join(work, 'returned.glb'), 1, session);
      const first = writes.find((write) => write.path.endsWith('quad.tga'))!.content;

      editor.held.clear();
      writes.length = 0;
      await writeModelReturn(path.join(work, 'returned.glb'), 2, session);
      assert.strictEqual(writes.find((write) => write.path.endsWith('quad.tga'))!.content, first);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });

  const editClip = (glb: Uint8Array, by: number) => {
    const file = readBack(glb);
    const animation = file.document.animations[0];
    const channel = animation.channels.find((each) => each.target.node === 1 && each.target.path === 'translation')!;
    const output = animation.samplers[channel.sampler].output;

    setFloat(file, output, 2, 2, readGltfAccessor(file, output).values[8] - by);
    return file;
  };
  const leaveOutAnimations = (file: GltfFile) => {
    const left = structuredClone(file.document);

    left.animations = [];
    return repack(left, file.binary);
  };

  test('a clip edited in one save and left out as unchanged by the next keeps its edit, never the original', async () => {
    const { session, exported, writes, work, editor } = await createTextureSession([]);

    try {
      const edited = editClip(exported.glb, 5);

      await writeFile(path.join(work, 'save-1.glb'), repack(edited.document, edited.binary));
      await writeModelReturn(path.join(work, 'save-1.glb'), 1, session, { sequence: 1, unchanged: new Map() });
      const clip = editor.held.get('unit_idla.w3d');

      assert.ok(clip, 'the edited clip is in the editor');
      const moved = readBack(leaveOutAnimations(edited));
      const quad = moved.document.meshes.findIndex((mesh) => mesh.name === 'QUAD');

      setFloat(moved, moved.document.meshes[quad].primitives[0].attributes.POSITION, 1, 0, 3);
      writes.length = 0;
      await writeFile(path.join(work, 'save-2.glb'), repack(moved.document, moved.binary));
      const second = await writeModelReturn(path.join(work, 'save-2.glb'), 2, session, { sequence: 2, unchanged: new Map([['UNIT_IDLA', 1]]) });

      assert.strictEqual(second.refusal, undefined);
      assert.deepStrictEqual(writes.map((write) => write.path), ['art/w3d/un/unit_skn.w3d'], 'the model alone is written');
      assert.strictEqual(editor.held.get('unit_idla.w3d'), clip, 'the clip keeps its edit');
      assert.match(second.report, /Clip UNIT_IDLA changed/, 'the report says what the clip holds, as a full export would');
      editor.held.delete('unit_idla.w3d');
      writes.length = 0;
      await writeModelReturn(path.join(work, 'save-2.glb'), 3, session, { sequence: 3, unchanged: new Map([['UNIT_IDLA', 1]]) });
      assert.deepStrictEqual(Buffer.from(writes.find((write) => write.path.endsWith('unit_idla.w3d'))!.content), Buffer.from(clip));
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });

  test('a clip left out as unchanged since the start is the original, and one since an export bigFS never took asks for every animation', async () => {
    const { session, exported, writes, work } = await createTextureSession([]);

    try {
      await writeFile(path.join(work, 'left.glb'), leaveOutAnimations(readBack(exported.glb)));
      const fromStart = await writeModelReturn(path.join(work, 'left.glb'), 1, session, { sequence: 1, unchanged: new Map([['UNIT_IDLA', 0]]) });

      assert.strictEqual(fromStart.refusal, undefined);
      assert.deepStrictEqual(writes, []);
      assert.doesNotMatch(fromStart.report, /not in the export/);

      const missed = await writeModelReturn(path.join(work, 'left.glb'), 2, session, { sequence: 3, unchanged: new Map([['UNIT_IDLA', 2]]) });

      assert.strictEqual(missed.needsFullExport, true);
      assert.match(missed.refusal ?? '', /UNIT_IDLA as unchanged since an export bigFS did not take/);
      assert.deepStrictEqual(writes, []);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });

  test('a renamed animation comes back as a new clip and keeps its file when left out after, and a deleted one keeps the original', async () => {
    const { session, exported, writes, work } = await createTextureSession([]);

    try {
      const renamed = readBack(exported.glb);

      renamed.document.animations[0].name = 'UNIT_WAVE';
      await writeFile(path.join(work, 'renamed.glb'), repack(renamed.document, renamed.binary));
      const first = await writeModelReturn(path.join(work, 'renamed.glb'), 1, session, { sequence: 1, unchanged: new Map() });

      assert.deepStrictEqual(writes.map((write) => write.path), ['art/w3d/un/unit_wave.w3d', 'art/compiledtextures/qu/quad.tga']);
      assert.match(first.report, /Clip UNIT_IDLA is not in the export; unit_idla\.w3d is kept as it was/);
      const wave = writes[0].content;

      writes.length = 0;
      await writeFile(path.join(work, 'left.glb'), leaveOutAnimations(renamed));
      const second = await writeModelReturn(path.join(work, 'left.glb'), 2, session, { sequence: 2, unchanged: new Map([['UNIT_WAVE', 1]]) });

      assert.strictEqual(second.refusal, undefined);
      assert.deepStrictEqual(writes, [], 'the new clip is in the editor already');
      assert.match(second.report, /Clip UNIT_WAVE is new/);
      const third = await writeModelReturn(path.join(work, 'left.glb'), 3, session, { sequence: 3, unchanged: new Map() });

      assert.match(third.report, /Clip UNIT_IDLA is not in the export/);
      assert.ok(!/unit_wave/.test(third.report) && wave.length, 'the deleted new clip is gone from the return');
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });

  test('an animation left out as unchanged against bones that changed since is refused, asking for every animation', () => {
    const set = buildSet();
    const exported = w3dToGltf(set.model, undefined, set.clips);
    const first = gltfToW3d(set, exported.glb);

    assert.ok(!('error' in first));
    const moved = readBack(exported.glb);

    moved.document.nodes[1].translation = [5, 5, 5];
    moved.document.animations = [];
    const result = gltfToW3d(set, repack(moved.document, moved.binary), undefined, { unchangedAnimations: new Map([['UNIT_IDLA', first.animations.get('UNIT_IDLA')]]) });

    assert.ok('error' in result && result.needsFullExport, 'error' in result ? result.error : 'converted');
  });

  test('an animation that comes back with the same keys over the same bones is neither sampled nor compared again', () => {
    const set = buildSet();
    const exported = w3dToGltf(set.model, undefined, set.clips);
    const memory = createReturnMemory();
    const first = gltfToW3d(set, exported.glb, undefined, { memory });
    const read = memory.reads.get('UNIT_IDLA')?.animation;

    assert.ok(!('error' in first) && read, 'the animation is kept');
    const moved = readBack(exported.glb);
    const quad = moved.document.meshes.findIndex((mesh) => mesh.name === 'QUAD');

    setFloat(moved, moved.document.meshes[quad].primitives[0].attributes.POSITION, 1, 0, 3);
    const second = gltfToW3d(set, repack(moved.document, moved.binary), undefined, { memory });

    assert.ok(!('error' in second));
    assert.strictEqual(memory.reads.get('UNIT_IDLA')?.animation, read);
    assert.strictEqual(second.animations.get('UNIT_IDLA'), first.animations.get('UNIT_IDLA'), 'what was made of it is taken again');
    assert.deepStrictEqual(findChanged(second), ['unit_skn.w3d']);
    const edited = editClip(exported.glb, 5);
    const third = gltfToW3d(set, repack(edited.document, edited.binary), undefined, { memory });

    assert.notStrictEqual(memory.reads.get('UNIT_IDLA')?.animation, read);
    assert.deepStrictEqual(findChanged(third), ['unit_idla.w3d']);
    assert.deepStrictEqual(findChanged(gltfToW3d(set, repack(edited.document, edited.binary))), ['unit_idla.w3d'], 'as without the memory');
  });

  test('a file that comes back as the last one did is not converted again, unless what was left out differs', async () => {
    const { session, exported, work } = await createTextureSession([]);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const conversion = require('../../game/modelExchange/gltfToW3d') as { gltfToW3d: typeof gltfToW3d };
    const convert = conversion.gltfToW3d;
    let calls = 0;

    conversion.gltfToW3d = (...args: Parameters<typeof gltfToW3d>) => {
      calls++;
      return convert(...args);
    };
    try {
      await writeFile(path.join(work, 'save-1.glb'), exported.glb);
      await writeFile(path.join(work, 'save-2.glb'), exported.glb);
      await writeModelReturn(path.join(work, 'save-1.glb'), 1, session, { sequence: 1, unchanged: new Map() });
      const again = await writeModelReturn(path.join(work, 'save-2.glb'), 2, session, { sequence: 2, unchanged: new Map() });

      assert.strictEqual(calls, 1);
      assert.strictEqual(again.refusal, undefined);
      await writeModelReturn(path.join(work, 'save-2.glb'), 3, session, { sequence: 3, unchanged: new Map([['UNIT_IDLA', 0]]) });
      assert.strictEqual(calls, 2);
    } finally {
      conversion.gltfToW3d = convert;
      await rm(work, { recursive: true, force: true });
    }
  });

  test('a PNG unchanged since the last return is not read again', async () => {
    const { session, exported, work } = await createTextureSession([]);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const reading = require('../../node/readBounded') as { readBounded: (file: string, maxBytes: number) => Promise<Uint8Array> };
    const read = reading.readBounded;
    const pngReads: string[] = [];

    reading.readBounded = (file, maxBytes) => {
      if (file.endsWith('.png')) {
        pngReads.push(path.basename(file));
      }
      return read(file, maxBytes);
    };
    try {
      await writeFile(path.join(work, 'returned.glb'), exported.glb);
      await writeModelReturn(path.join(work, 'returned.glb'), 1, session);
      assert.deepStrictEqual(pngReads, ['quad.png']);
      await writeModelReturn(path.join(work, 'returned.glb'), 2, session);
      assert.deepStrictEqual(pngReads, ['quad.png'], 'not read again');
      await writeFile(path.join(work, 'quad.png'), encodePng({ width: 2, height: 1, pixels: Uint8Array.of(200, 0, 0, 255, 0, 0, 0, 255) }));
      await writeModelReturn(path.join(work, 'returned.glb'), 3, session);
      assert.deepStrictEqual(pngReads, ['quad.png', 'quad.png']);
    } finally {
      reading.readBounded = read;
      await rm(work, { recursive: true, force: true });
    }
  });

  test("a session's returns are compared with the work folder's own export, read back once while the program starts", async () => {
    const { session, exported, writes, work } = await createTextureSession([]);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const conversion = require('../../game/modelExchange/gltfToW3d') as { prepareGltfReturn: typeof prepareGltfReturn };
    const prepare = conversion.prepareGltfReturn;
    const prepared: ReturnType<typeof prepareGltfReturn>[] = [];

    conversion.prepareGltfReturn = (...args: Parameters<typeof prepareGltfReturn>) => {
      const base = prepare(...args);

      prepared.push(base);
      return base;
    };
    try {
      const base = prepareModelReturn(session);

      assert.ok(!('error' in base));
      assert.strictEqual(base.made, exported, 'the export is not made again');
      assert.deepStrictEqual([...base.expectedClips.keys()], ['UNIT_IDLA']);
      const edited = editClip(exported.glb, 5);

      await writeFile(path.join(work, 'returned.glb'), repack(edited.document, edited.binary));
      await writeModelReturn(path.join(work, 'returned.glb'), 1, session);
      assert.strictEqual(prepared.length, 1, 'the first save finds it read');
      assert.ok(writes.some((write) => write.path.endsWith('unit_idla.w3d')));
    } finally {
      conversion.prepareGltfReturn = prepare;
      await rm(work, { recursive: true, force: true });
    }
  });

  test('a model whose editor holds unsaved edits is converted from them', async () => {
    const set = buildSet();
    const disk = writeW3dChunkTree(set.model.chunks);
    const file = readBack(w3dToGltf(set.model, undefined, set.clips).glb);
    const quad = file.document.meshes.findIndex((mesh) => mesh.name === 'QUAD');

    setFloat(file, file.document.meshes[quad].primitives[0].attributes.POSITION, 1, 0, 3);
    const edited = findFile(gltfToW3d(set, repack(file.document, file.binary)), 'unit_skn.w3d').bytes;
    const names = new Map([
      ['unit_skn.w3d', { path: 'art/w3d/un/unit_skn.w3d' }],
      ['unit_idla.w3d', { path: 'art/w3d/un/unit_idla.w3d' }],
    ]);
    const gameView = { getNames: async () => names } as unknown as GameViewModel;
    const locator = { read: async (name: string) => (name === 'unit_idla.w3d' ? writeW3dChunkTree(set.clips[0].chunks) : name === 'unit_skn.w3d' ? disk : undefined) } as unknown as EntryLocator;
    const asked: string[] = [];
    const work = await prepareModelWork({} as Uri, 'unit_skn.w3d', disk, gameView, locator, (modelGamePath, name) => {
      asked.push(`${modelGamePath} ${name}`);
      return name === 'unit_skn.w3d' ? { content: edited } : undefined;
    });

    try {
      assert.deepStrictEqual(Buffer.from(work.files.find((each) => each.role === 'model')!.bytes), Buffer.from(edited));
      assert.ok(asked.includes('art/w3d/un/unit_skn.w3d unit_skn.w3d'), 'the editor of the model in the mod is asked');
    } finally {
      await rm(work.work, { recursive: true, force: true });
    }
  });

  test('a changed model brings the textures it draws that the mod has no copy of, unchanged and in their own format', async () => {
    for (const held of [[], ['art/compiledtextures/qu/quad.tga']]) {
      const { session, exported, files, writes, work } = await createTextureSession(held);
      const file = readBack(exported.glb);
      const quad = file.document.meshes.findIndex((mesh) => mesh.name === 'QUAD');

      setFloat(file, file.document.meshes[quad].primitives[0].attributes.POSITION, 1, 0, 3);
      try {
        await writeFile(path.join(work, 'model.bin'), file.binary);
        await writeFile(path.join(work, 'model.gltf'), JSON.stringify({ ...file.document, buffers: [{ uri: 'model.bin', byteLength: file.binary.length }] }));
        const result = await writeModelReturn(path.join(work, 'model.gltf'), 1, session);

        assert.strictEqual(result.refusal, undefined);
        if (held.length) {
          assert.deepStrictEqual(writes.map((write) => write.path), ['art/w3d/un/unit_skn.w3d']);
        } else {
          assert.deepStrictEqual(writes.map((write) => write.path), ['art/w3d/un/unit_skn.w3d', 'art/compiledtextures/qu/quad.tga']);
          assert.deepStrictEqual(Buffer.from(writes[1].content), Buffer.from(files[2].bytes));
          assert.match(result.report, /quad\.tga: copied unchanged/);
        }
      } finally {
        await rm(work, { recursive: true, force: true });
      }
    }
  });

  test('copying into the mod anyway writes the set as the game has it, textures included, and a later unchanged save writes nothing', async () => {
    const { session, exported, files, writes, work } = await createTextureSession([]);

    try {
      const copied = await copyModelSet(session);

      assert.strictEqual(copied.refusal, undefined);
      assert.deepStrictEqual(copied.written.map((write) => write.gamePath), files.map((file) => file.gamePath));
      writes.forEach((write, index) => assert.deepStrictEqual(Buffer.from(write.content), Buffer.from(files[index].bytes), write.path));
      writes.length = 0;
      await writeFile(path.join(work, 'returned.glb'), exported.glb);
      const again = await writeModelReturn(path.join(work, 'returned.glb'), 1, session);

      assert.deepStrictEqual(again.written, []);
      assert.deepStrictEqual(writes, []);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });

  test('the notice after a save names the model, counts the rest and says where it was written, that it is unsaved, or that nothing changed', () => {
    const write = (gamePath: string) => ({ gamePath, path: gamePath });

    assert.deepStrictEqual(
      describeModelSave(
        { written: [write('art/w3d/gu/guarcher_skn.w3d'), write('art/compiledtextures/gu/guarcher.dds')] },
        'MyMod.big',
        'guarcher_skn.w3d',
        'Blender',
      ),
      {
        kind: 'written',
        message:
          "The save in Blender wrote guarcher_skn.w3d and 1 texture into MyMod.big at art/w3d/gu/ and art/compiledtextures/gu/. Ctrl+Z in the model's editor undoes it.",
      },
    );
    assert.deepStrictEqual(
      describeModelSave(
        { written: [write('art/w3d/gu/guarcher_skn.w3d'), write('art/w3d/gu/guarcher_idla.w3d'), write('art/w3d/gu/guarcher_runa.w3d')] },
        'MyMod',
        'guarcher_skn.w3d',
        'Blender',
      ).message,
      "The save in Blender wrote guarcher_skn.w3d and 2 other W3D files into MyMod at art/w3d/gu/. Ctrl+Z in the model's editor undoes it.",
    );
    assert.deepStrictEqual(describeModelSave({ written: [write('art/w3d/gu/guarcher_skn.w3d')], isUnsaved: true }, 'MyMod.big', 'guarcher_skn.w3d', 'Blender'), {
      kind: 'unsaved',
      message:
        "The save in Blender changed guarcher_skn.w3d, but it could not be written into MyMod.big; it is unsaved in the model's editor, where Ctrl+S tries again and Ctrl+Z undoes it.",
    });
    assert.deepStrictEqual(describeModelSave({ written: [] }, 'MyMod', 'guarcher_skn.w3d', 'Blender'), {
      kind: 'unchanged',
      message: 'No changes found in the save in Blender; nothing was taken.',
    });
    assert.deepStrictEqual(describeModelSave({ written: [], refusal: 'W3D.big came with the game.' }, 'W3D.big', 'a.w3d', 'Blender'), {
      kind: 'refused',
      message: 'The save in Blender was not taken for W3D.big: W3D.big came with the game.',
    });
  });

  test('materials carry their normal map, colours and blending into glTF, and the sidecar records detail, vertex colours and passes', () => {
    const meshOf = (name: string, attributes: number, ...chunks: Uint8Array[]) =>
      buildChunk(
        0x000,
        concatBytes(
          buildChunk(0x01f, meshHeader(name, 'UNIT', attributes)),
          buildChunk(0x002, encodeFloats(0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0)),
          buildChunk(0x020, triangles([0, 1, 2, 1, 3, 2])),
          ...chunks,
        ),
        true,
      );
    const textureTable = (...names: string[]) =>
      buildChunk(0x030, concatBytes(...names.map((name) => buildChunk(0x031, buildChunk(0x032, encodeName(name, name.length + 1)), true))), true);
    const shader = (srcBlend: number, destBlend: number, detailColor = 0) => {
      const bytes = new Uint8Array(16);

      bytes.set([3, 1, 0, destBlend, 0, 1, 0, srcBlend, 1, detailColor], 0);
      return buildChunk(0x029, bytes);
    };
    const stage = (id: number, uv: number) =>
      buildChunk(0x048, concatBytes(buildChunk(0x049, encodeUints(id)), buildChunk(0x04a, encodeFloats(0, uv, 1, uv, 0, 1, 1, 1))), true);
    const vertexMaterial = (diffuse: number) => {
      const info = new Uint8Array(32);

      info.set([diffuse, diffuse, diffuse], 8);
      new DataView(info.buffer).setFloat32(24, 1, true);
      return buildChunk(0x02a, buildChunk(0x02b, buildChunk(0x02d, info), true), true);
    };
    const fxText = (text: string) => concatBytes(encodeUints(text.length + 1), encodeName(text, text.length + 1));
    const fxProperty = (type: number, name: string, value: Uint8Array) =>
      buildChunk(0x053, concatBytes(encodeUints(type, name.length + 1), encodeName(name, name.length + 1), value));
    const fxHeader = new Uint8Array(37);

    fxHeader[0] = 1;
    fxHeader.set(encodeName('NormalMapped.fx', 32), 1);
    const normalMapped = meshOf(
      'ARMOUR',
      0,
      buildChunk(
        0x050,
        buildChunk(
          0x051,
          concatBytes(
            buildChunk(0x052, fxHeader),
            fxProperty(1, 'DiffuseTexture', fxText('Unit.tga')),
            fxProperty(1, 'NormalMap', fxText('Unit_NRM.tga')),
            fxProperty(5, 'DiffuseColor', encodeFloats(0.5, 0.5, 0.5, 1)),
            fxProperty(5, 'SpecularColor', encodeFloats(0.25, 0.25, 0.25, 1)),
            fxProperty(2, 'BumpScale', encodeFloats(2)),
          ),
          true,
        ),
        true,
      ),
      buildChunk(0x038, concatBytes(buildChunk(0x03f, encodeUints(0)), buildChunk(0x04a, encodeFloats(0, 0, 1, 0, 0, 1, 1, 1))), true),
    );
    const glowing = meshOf(
      'GLOW',
      0x00002000,
      vertexMaterial(255),
      shader(1, 1, 2),
      textureTable('Glow.tga', 'Noise.tga'),
      buildChunk(
        0x038,
        concatBytes(
          buildChunk(0x039, encodeUints(0)),
          buildChunk(0x03a, encodeUints(0)),
          buildChunk(0x03b, Uint8Array.of(255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255)),
          stage(0, 0),
          stage(1, 0.5),
        ),
        true,
      ),
    );
    const tree = readW3dChunkTree(concatBytes(normalMapped, glowing));

    assert.ok(!('error' in tree));
    const exported = w3dToGltf({ file: 'unit.w3d', chunks: tree.chunks }, undefined, [], (texture) => `${texture.toLowerCase().replace('.tga', '')}.png`);
    const { document } = readBack(exported.glb);
    const armour = document.materials.find((material) => material.name?.startsWith('ARMOUR'))!;
    const glow = document.materials.find((material) => material.name?.startsWith('GLOW'))!;
    const imageOf = (index: number | undefined) => document.images[document.textures[index!].source!].uri;

    assert.strictEqual(imageOf(armour.pbrMetallicRoughness?.baseColorTexture?.index), 'unit.png');
    assert.strictEqual(imageOf(armour.normalTexture?.index), 'unit_nrm.png');
    assert.strictEqual(armour.normalTexture?.scale, 2);
    assert.deepStrictEqual(armour.pbrMetallicRoughness?.baseColorFactor, [0.5, 0.5, 0.5, 1]);
    assert.strictEqual(glow.alphaMode, 'BLEND');
    assert.strictEqual(glow.doubleSided, true);

    const armourPass = exported.sidecar.materials[armour.name!].passes[0];
    const glowPass = exported.sidecar.materials[glow.name!].passes[0];

    assert.deepStrictEqual(armourPass.normalMap, { image: 'unit_nrm.png', uv: 0, scale: 2 });
    assert.deepStrictEqual(armourPass.specular, [0.25, 0.25, 0.25]);
    assert.strictEqual(armourPass.image, 'unit.png');
    assert.strictEqual(glowPass.blend, 'additive');
    assert.strictEqual(glowPass.hasVertexColours, true);
    assert.strictEqual(glowPass.image, 'glow.png');
    assert.deepStrictEqual(glowPass.detail, { image: 'noise.png', uv: 1, colour: 2, alpha: 0 });
    assert.strictEqual(exported.sidecar.materials[glow.name!].mesh, 'UNIT.GLOW');
  });

  test('a GLB saved into the watched folder is handed over once it holds still, and again when saved anew', async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), 'bigfs-gltf-watch-'));
    const found: string[] = [];
    const watch = watchSavedModels(folder, async (file) => void found.push(path.basename(file)), 60_000);

    try {
      await writeFile(path.join(folder, 'model.glb'), 'one');
      await writeFile(path.join(folder, 'notes.txt'), 'x');
      await watch.check();
      assert.deepStrictEqual(found, [], 'a file seen once may still be written');
      await watch.check();
      await watch.check();
      assert.deepStrictEqual(found, ['model.glb']);
      await writeFile(path.join(folder, 'model.glb'), 'two, longer');
      await watch.check();
      await watch.check();
      assert.deepStrictEqual(found, ['model.glb', 'model.glb']);
    } finally {
      watch.dispose();
      await rm(folder, { recursive: true, force: true });
    }
  });

  test('a glTF whose .bin is still being written is handed over once the .bin holds still too', async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), 'bigfs-gltf-watch-bin-'));
    const found: { name: string; bin: number }[] = [];
    const watch = watchSavedModels(
      folder,
      async (file) => void found.push({ name: path.basename(file), bin: (await readFile(path.join(folder, 'model.bin'))).length }),
      60_000,
    );

    try {
      await writeFile(path.join(folder, 'model.gltf'), JSON.stringify({ asset: { version: '2.0' }, buffers: [{ uri: 'model.bin', byteLength: 8 }] }));
      await writeFile(path.join(folder, 'model.bin'), Uint8Array.of(1, 2, 3, 4));
      await watch.check();
      await writeFile(path.join(folder, 'model.bin'), Uint8Array.of(1, 2, 3, 4, 5, 6));
      await watch.check();
      await writeFile(path.join(folder, 'model.bin'), Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8));
      await watch.check();
      assert.strictEqual(found.length, 0, 'not while the .bin grows');
      await watch.check();
      assert.deepStrictEqual(found, [{ name: 'model.gltf', bin: 8 }], 'once, whole');
      await writeFile(path.join(folder, 'model.bin'), Uint8Array.of(8, 7, 6, 5, 4, 3, 2, 1, 0));
      await watch.check();
      await watch.check();
      assert.deepStrictEqual(found.map((each) => each.bin), [8, 9]);
    } finally {
      watch.dispose();
      await rm(folder, { recursive: true, force: true });
    }
  });
});
