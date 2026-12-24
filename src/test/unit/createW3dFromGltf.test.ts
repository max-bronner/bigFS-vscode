import * as assert from 'assert';
import { createGltfBuilder } from '../../formats/gltf/createGltfBuilder';
import type { GltfDocument } from '../../formats/gltf/gltfDocument';
import { readGltf } from '../../formats/gltf/readGltf';
import { writeGlb } from '../../formats/gltf/writeGlb';
import { readGltfImages } from '../../formats/gltf/readGltfImages';
import { readW3dMeshTables } from '../../formats/w3d/readW3dMeshTables';
import { W3D_CHUNK } from '../../formats/w3d/w3dChunkIds';
import { readW3dObjectName, readW3dPivots, readW3dSubObjects } from '../../formats/w3d/w3dChunkNames';
import { readW3dChunkTree } from '../../formats/w3d/w3dChunkTree';
import type { W3dChunkNode } from '../../formats/w3d/w3dChunkTree';
import { parseW3d } from '../../formats/w3d/w3dTools';
import { createW3dFromGltf, getW3dModelName } from '../../game/modelExchange/createW3dFromGltf';
import { w3dToGltf } from '../../game/modelExchange/w3dToGltf';
import { buildChunk, concatBytes, encodeFloats, encodeName, encodeUints, meshHeader, pivot, triangle } from './w3dSynth';

const buildModel = () =>
  concatBytes(
    buildChunk(
      0x100,
      concatBytes(
        buildChunk(0x101, concatBytes(encodeUints(0), encodeName('SRC_SKN', 16), encodeUints(2), encodeFloats(0, 0, 0))),
        buildChunk(0x102, concatBytes(pivot('ROOTTRANSFORM', 0xffffffff, [0, 0, 0]), pivot('ARM', 0, [0, 0, 1]))),
      ),
      true,
    ),
    buildChunk(
      0x000,
      concatBytes(
        buildChunk(0x01f, meshHeader('BODY', 'SRC_SKN')),
        buildChunk(0x002, encodeFloats(0, 0, 0, 1, 0, 0, 0, 1, 0)),
        buildChunk(0x020, triangle(0, 1, 2)),
        buildChunk(0x029, Uint8Array.of(3, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0)),
        buildChunk(0x030, buildChunk(0x031, buildChunk(0x032, encodeName('Rock.tga', 9)), true), true),
        buildChunk(
          0x038,
          concatBytes(
            buildChunk(0x03a, encodeUints(0)),
            buildChunk(0x048, concatBytes(buildChunk(0x049, encodeUints(0)), buildChunk(0x04a, encodeFloats(0, 0, 1, 0, 0, 1))), true),
          ),
          true,
        ),
      ),
      true,
    ),
    buildChunk(
      0x700,
      concatBytes(
        buildChunk(0x701, concatBytes(encodeUints(0, 1), encodeName('SRC_SKN', 16), encodeName('SRC_SKN', 16))),
        buildChunk(
          0x702,
          concatBytes(buildChunk(0x703, concatBytes(encodeUints(1), encodeFloats(0))), buildChunk(0x704, concatBytes(encodeUints(1), encodeName('SRC_SKN.BODY', 32)))),
          true,
        ),
      ),
      true,
    ),
  );

const buildForeignGlb = (settings: { material?: unknown; mesh?: unknown } = {}): Uint8Array => {
  const tree = readW3dChunkTree(buildModel());

  assert.ok(!('error' in tree));
  const read = readGltf(w3dToGltf({ file: 'src_skn.w3d', chunks: tree.chunks }, undefined, [], (texture) => texture.replace(/\.tga$/i, '.png')).glb);

  assert.ok(!('error' in read));
  const document = structuredClone(read.document) as GltfDocument;

  for (const each of [...document.nodes, ...document.materials, ...document.meshes]) {
    delete each.extras;
  }
  document.materials.forEach((material) => {
    if (settings.material !== undefined) {
      material.extras = { bigfs_w3d: JSON.stringify(settings.material) };
    }
  });
  document.nodes.forEach((node) => {
    if (settings.mesh !== undefined && typeof node.mesh === 'number') {
      node.extras = { bigfs_w3d_mesh: JSON.stringify(settings.mesh) };
    }
  });
  document.nodes[0].name = 'Armature';
  return writeGlb(document, read.binary);
};

const convert = (glb: Uint8Array) => {
  const result = createW3dFromGltf('ROCKMODEL', glb, (image) => image.replace(/\.[^.]*$/, '.tga'));

  assert.ok(!('error' in result), 'error' in result ? result.error : '');
  const [model] = result.files;
  const tree = readW3dChunkTree(model.bytes);

  assert.ok(!('error' in tree), 'error' in tree ? tree.error : '');
  return { result, model, chunks: tree.chunks };
};

const findMeshes = (chunks: readonly W3dChunkNode[]) => chunks.filter((chunk) => chunk.id === W3D_CHUNK.MESH);

suite('Model converter', () => {
  test('a model from another program becomes a W3D model: root bone first, its bones, meshes and HLOD, in the game\'s order', () => {
    const { model, chunks } = convert(buildForeignGlb());

    assert.strictEqual(model.file, 'rockmodel.w3d');
    assert.deepStrictEqual(
      chunks.map((chunk) => chunk.id),
      [W3D_CHUNK.HIERARCHY, W3D_CHUNK.MESH, W3D_CHUNK.HLOD],
    );
    const pivots = readW3dPivots(chunks[0]);

    assert.strictEqual(pivots[0].name, 'ROOTTRANSFORM');
    assert.strictEqual(pivots[0].parent, 0xffffffff);
    assert.ok(pivots.some((each) => each.name === 'ARM'));
    assert.strictEqual(readW3dObjectName(chunks[1]), 'ROCKMODEL.BODY');
    const [subObject] = readW3dSubObjects(chunks[2]);

    assert.strictEqual(subObject.name, 'ROCKMODEL.BODY');
    assert.strictEqual(pivots[subObject.boneIndex].name, 'ARM', 'the mesh rides the bone it hung under');
    assert.deepStrictEqual(readW3dMeshTables(chunks[1]).textures.map((texture) => texture.name), ['Rock.tga']);
    assert.strictEqual(parseW3d(model.bytes).meshes.length, 1);
  });

  test('the W3D settings a material and a mesh carry are written into the new mesh', () => {
    const { result, chunks } = convert(
      buildForeignGlb({
        material: { passes: [{ vertexMaterial: { emissive: [1, 0.5, 0], opacity: 0.5 }, shader: { srcBlend: 2, destBlend: 5, depthMask: 0 }, stages: [] }] },
        mesh: { hidden: true, collision: ['projectile'], sortLevel: 1 },
      }),
    );
    const tables = readW3dMeshTables(findMeshes(chunks)[0]);

    assert.deepStrictEqual(tables.vertexMaterials[0].emissive, [1, 128 / 255, 0]);
    assert.strictEqual(tables.vertexMaterials[0].opacity, 0.5);
    assert.deepStrictEqual([tables.shaders[0].srcBlend, tables.shaders[0].destBlend, tables.shaders[0].depthMask], [2, 5, 0]);
    assert.strictEqual(tables.header.attributes, 0x1000 | 0x20);
    assert.strictEqual(tables.header.sortLevel, 1);
    assert.ok(result.findings.some((line) => line.includes('emissive 255 128 0')));
  });

  test('bytes that are not glTF are refused with a message', () => {
    const result = createW3dFromGltf('X', new TextEncoder().encode('not a model'), () => undefined);

    assert.ok('error' in result);
  });

  test('a model is named as the game takes it', () => {
    assert.strictEqual(getW3dModelName('my rock (final).blend'.replace(/\.blend$/, '')), 'MY_ROCK__FINAL_');
    assert.strictEqual(getW3dModelName('averyveryverylongname'), 'AVERYVERYVERYLO');
    assert.strictEqual(getW3dModelName(''), 'MODEL');
  });

  test('a glTF\'s images are read from its binary chunk and data URIs, bounded by the bytes present', () => {
    const builder = createGltfBuilder('test');
    const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 1, 2, 3);

    builder.addIntegers(png, 'SCALAR');
    builder.document.images.push(
      { name: 'rock', bufferView: builder.document.bufferViews.length - 1, mimeType: 'image/png' },
      { uri: `data:image/png;base64,${btoa(String.fromCharCode(...png))}` },
      { uri: 'textures/moss%20green.png' },
    );
    builder.document.bufferViews.push({ buffer: 0, byteOffset: 0, byteLength: 1 << 30 });
    builder.document.images.push({ name: 'forged', bufferView: builder.document.bufferViews.length - 1 });
    const read = readGltf(builder.writeGlb());

    assert.ok(!('error' in read));
    const images = readGltfImages(read, (uri) => (uri === 'textures/moss%20green.png' ? png : undefined));

    assert.deepStrictEqual(
      images.map((image) => [image.name, image.bytes && Array.from(image.bytes)]),
      [['rock', Array.from(png)], ['image1', Array.from(png)], ['moss green.png', Array.from(png)], ['forged', undefined]],
    );
  });
});
