import * as assert from 'assert';
import type { GltfDocument } from '../../formats/gltf/gltfDocument';
import { readGltf } from '../../formats/gltf/readGltf';
import { writeGlb } from '../../formats/gltf/writeGlb';
import { readW3dChunkTree, writeW3dChunkTree } from '../../formats/w3d/w3dChunkTree';
import type { W3dChunkNode } from '../../formats/w3d/w3dChunkTree';
import { W3D_CHUNK } from '../../formats/w3d/w3dChunkIds';
import { UV_MAPPER, parseUvMapper } from '../../formats/w3d/w3dUvMapper';
import { setW3dUvMapper } from '../../formats/w3d/writeUvMapper';
import { readMapperName, readReturnedMaterialSettings } from '../../game/modelExchange/exchangeW3dSettings';
import type { MaterialSettings, MeshSettings } from '../../game/modelExchange/exchangeW3dSettings';
import { editW3dMeshTables } from '../../formats/w3d/editW3dMeshTables';
import { readW3dMeshTables } from '../../formats/w3d/readW3dMeshTables';
import { gltfToW3d } from '../../game/modelExchange/gltfToW3d';
import type { W3dOriginalSet } from '../../game/modelExchange/gltfToW3d';
import { w3dToGltf } from '../../game/modelExchange/w3dToGltf';
import type { ModelSidecar } from '../../game/modelExchange/w3dToGltf';
import { buildChunk, concatBytes, encodeFloats, encodeName, encodeUints, meshHeader } from './w3dSynth';

const ARGS0 = 'UPerSec=0.3f\r\nVPerSec=0\r\nUScale=1\r\nVScale=1 ; keep this\r\nExtra=7';
const ARGS1 = 'Speed=0.1\r\nUCenter=0.5\r\nVCenter=0.5\r\nUScale=1\r\nVScale=1';
const ATTRIBUTES = ((UV_MAPPER.LINEAR_OFFSET << 16) | (UV_MAPPER.ROTATE << 8)) >>> 0;

const text = (value: string) => encodeName(value, value.length + 1);
const QUAD = { positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], uvs: [0, 0, 1, 0, 1, 1, 0, 1], indices: [0, 1, 2, 0, 2, 3] };
const triangles = (indices: number[]) =>
  concatBytes(
    ...Array.from({ length: indices.length / 3 }, (_value, at) =>
      concatBytes(encodeUints(indices[at * 3], indices[at * 3 + 1], indices[at * 3 + 2], 13), encodeFloats(0, 0, 1, 0)),
    ),
  );

const buildHierarchy = (name: string) =>
  buildChunk(
    0x100,
    concatBytes(
      buildChunk(0x101, concatBytes(encodeUints(0x00040001), encodeName(name, 16), encodeUints(2), encodeFloats(0, 0, 0))),
      buildChunk(
        0x102,
        concatBytes(
          concatBytes(encodeName('ROOTTRANSFORM', 16), encodeUints(0xffffffff), encodeFloats(0, 0, 0, 0, 0, 0, 0, 0, 0, 1)),
          concatBytes(encodeName('HAND', 16), encodeUints(0), encodeFloats(5, 0, 0, 0, 0, 0, 0, 0, 0, 1)),
        ),
      ),
    ),
    true,
  );

const buildMaterials = (hasBit: boolean) =>
  concatBytes(
    buildChunk(0x028, encodeUints(1, 1, 1, 1)),
    buildChunk(
      0x02a,
      buildChunk(
        0x02b,
        concatBytes(
          buildChunk(W3D_CHUNK.VERTEX_MATERIAL_NAME, encodeName('Skin', 8)),
          buildChunk(
            W3D_CHUNK.VERTEX_MATERIAL_INFO,
            concatBytes(encodeUints(ATTRIBUTES), Uint8Array.of(255, 255, 255, 0, 200, 100, 50, 0, 0, 0, 0, 0, 0, 0, 0, 0), encodeFloats(1, 1, 0)),
          ),
          buildChunk(W3D_CHUNK.VERTEX_MAPPER_ARGS0, text(ARGS0), hasBit),
          buildChunk(W3D_CHUNK.VERTEX_MAPPER_ARGS1, text(ARGS1), hasBit),
        ),
        true,
      ),
      true,
    ),
    buildChunk(0x029, Uint8Array.of(3, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0)),
    buildChunk(0x030, buildChunk(0x031, buildChunk(0x032, encodeName('Quad.tga', 9)), true), true),
    buildChunk(
      0x038,
      concatBytes(
        buildChunk(0x039, encodeUints(0)),
        buildChunk(0x03a, encodeUints(0)),
        buildChunk(0x048, concatBytes(buildChunk(0x049, encodeUints(0)), buildChunk(0x04a, encodeFloats(...QUAD.uvs))), true),
      ),
      true,
    ),
  );

const buildSet = (hasBit = false): W3dOriginalSet => {
  const bytes = concatBytes(
    buildHierarchy('UNIT_SKN'),
    buildChunk(
      0x000,
      concatBytes(
        buildChunk(0x01f, meshHeader('QUAD', 'UNIT_SKN')),
        buildChunk(0x002, encodeFloats(...QUAD.positions)),
        buildChunk(0x003, encodeFloats(...QUAD.normals)),
        buildChunk(0x020, triangles(QUAD.indices)),
        buildChunk(0x022, encodeUints(0, 1, 2, 3)),
        buildMaterials(hasBit),
      ),
      true,
    ),
    buildChunk(
      0x700,
      concatBytes(
        buildChunk(0x701, concatBytes(encodeUints(0, 1), encodeName('UNIT_SKN', 16), encodeName('UNIT_SKN', 16))),
        buildChunk(
          0x702,
          concatBytes(buildChunk(0x703, concatBytes(encodeUints(1), encodeFloats(0))), buildChunk(0x704, concatBytes(encodeUints(1), encodeName('UNIT_SKN.QUAD', 32)))),
          true,
        ),
      ),
      true,
    ),
  );
  const tree = readW3dChunkTree(bytes);

  assert.ok(!('error' in tree));
  return { model: { file: 'unit_skn.w3d', chunks: tree.chunks }, clips: [] };
};

const returnWith = (set: W3dOriginalSet, material: unknown, mesh?: unknown): Uint8Array => {
  const glb = w3dToGltf(set.model, undefined, []).glb;
  const read = readGltf(glb);

  assert.ok(!('error' in read));
  const document = structuredClone(read.document) as GltfDocument;

  document.materials.forEach((each) => {
    each.extras = { ...(each.extras as object), ...(material === undefined ? {} : { bigfs_w3d: material }) };
  });
  document.nodes.forEach((node) => {
    if (mesh !== undefined && typeof node.mesh === 'number') {
      node.extras = { ...(node.extras as object), bigfs_w3d_mesh: mesh };
    }
  });
  return writeGlb(document, read.binary);
};

const exportSidecar = (set = buildSet()): ModelSidecar => w3dToGltf(set.model, undefined, []).sidecar;

const exportedSettings = (): MaterialSettings => ({ passes: Object.values(exportSidecar().materials)[0].passes.map((pass) => pass.settings) });

const editSettings = (change: (settings: MaterialSettings) => void): string => {
  const settings = exportedSettings();

  change(settings);
  return JSON.stringify(settings);
};

const exportedMesh = (): MeshSettings => exportSidecar().meshes[0].settings!;

const convert = (material: unknown, mesh?: unknown, hasBit = false) => {
  const set = buildSet(hasBit);
  const result = gltfToW3d(set, material === undefined && mesh === undefined ? w3dToGltf(set.model, undefined, []).glb : returnWith(set, material, mesh));

  assert.ok(!('error' in result), 'error' in result ? result.error : '');
  return { set, result, file: result.files.find((each) => each.file === 'unit_skn.w3d')! };
};

const readMesh = (bytes: Uint8Array) => {
  const tree = readW3dChunkTree(bytes);

  assert.ok(!('error' in tree));
  return readW3dMeshTables(tree.chunks.find((chunk) => chunk.id === W3D_CHUNK.MESH)!);
};

const find = (chunks: readonly W3dChunkNode[], ...ids: number[]): W3dChunkNode | undefined => {
  const [id, ...rest] = ids;
  const chunk = chunks.find((each) => each.id === id);

  return rest.length ? (chunk?.isContainer ? find(chunk.children, ...rest) : undefined) : chunk;
};

const MATERIAL = [0, W3D_CHUNK.VERTEX_MATERIALS, W3D_CHUNK.VERTEX_MATERIAL] as const;
const readArgs = (bytes: Uint8Array, id: number): string | undefined => {
  const tree = readW3dChunkTree(bytes);

  assert.ok(!('error' in tree));
  const chunk = find(tree.chunks, ...MATERIAL, id);

  return chunk && !chunk.isContainer ? new TextDecoder().decode(chunk.payload.subarray(0, chunk.payload.indexOf(0))) : undefined;
};

const blankMapper = (bytes: Uint8Array): Uint8Array => {
  const tree = readW3dChunkTree(bytes);

  assert.ok(!('error' in tree));
  const blank = (chunks: readonly W3dChunkNode[]): W3dChunkNode[] =>
    chunks.map((chunk) =>
      chunk.isContainer
        ? { ...chunk, children: blank(chunk.children) }
        : chunk.id === W3D_CHUNK.VERTEX_MAPPER_ARGS0 || chunk.id === W3D_CHUNK.VERTEX_MAPPER_ARGS1
          ? { ...chunk, payload: new Uint8Array(0) }
          : chunk.id === W3D_CHUNK.VERTEX_MATERIAL_INFO
            ? { ...chunk, payload: chunk.payload.slice(4) }
            : chunk,
    );

  return writeW3dChunkTree(blank(tree.chunks));
};

suite('Blender W3D settings', () => {
  test('the export records each pass\'s settings and the table entries they are written back to', () => {
    const [pass] = Object.values(exportSidecar().materials)[0].passes;

    assert.deepStrictEqual(pass.tables, { vertexMaterials: [0], shader: 0, textures: [0] });
    assert.deepStrictEqual(
      pass.settings.stages.map((stage) => stage.mapper),
      [
        { type: 'LINEAR_OFFSET', args: { UPerSec: 0.3, VPerSec: 0, UScale: 1, VScale: 1 } },
        { type: 'ROTATE', args: { Speed: 0.1, UCenter: 0.5, VCenter: 0.5, UScale: 1, VScale: 1 } },
      ],
    );
    assert.deepStrictEqual(pass.settings.vertexMaterial?.diffuse, [200 / 255, 100 / 255, 50 / 255]);
    assert.strictEqual(pass.settings.shader?.depthCompare, 3);
    assert.strictEqual(pass.settings.stages[0].texture?.name, 'Quad.tga');
    assert.deepStrictEqual(exportedMesh(), {
      geometry: 'normal',
      hidden: false,
      twoSided: false,
      castShadow: false,
      shatterable: false,
      nPatchable: false,
      collision: [],
      sortLevel: 0,
      userText: '',
    });
  });

  test('a model that comes back with its settings as exported is byte for byte what it was', () => {
    const { set, file } = convert(JSON.stringify(exportedSettings()), JSON.stringify(exportedMesh()));

    assert.strictEqual(file.isChanged, false);
    assert.deepStrictEqual(file.bytes, writeW3dChunkTree(set.model.chunks));
  });

  test('a model that comes back without settings keeps them', () => {
    const { set, file } = convert(undefined);

    assert.strictEqual(file.isChanged, false);
    assert.deepStrictEqual(file.bytes, writeW3dChunkTree(set.model.chunks));
    assert.strictEqual(convert('{"unrelated":1}').file.isChanged, false);
  });

  test('an edited mapper argument changes that one line of that one stage and nothing else', () => {
    const { set, result, file } = convert(editSettings((settings) => (settings.passes[0].stages[0].mapper!.args.UPerSec = 0.7)));
    const before = writeW3dChunkTree(set.model.chunks);

    assert.strictEqual(file.isChanged, true);
    assert.deepStrictEqual(result.files.filter((each) => each.isChanged).map((each) => each.file), ['unit_skn.w3d']);
    assert.strictEqual(readArgs(file.bytes, W3D_CHUNK.VERTEX_MAPPER_ARGS0), 'UPerSec=0.7\r\nVPerSec=0\r\nUScale=1\r\nVScale=1 ; keep this\r\nExtra=7');
    assert.strictEqual(readArgs(file.bytes, W3D_CHUNK.VERTEX_MAPPER_ARGS1), ARGS1);
    assert.deepStrictEqual(blankMapper(file.bytes), blankMapper(before));
    assert.ok(result.findings.some((line) => line.includes('LINEAR_OFFSET (UPerSec=0.7)')));
  });

  test('another mapper type rewrites that stage\'s type and arguments and leaves the other stage', () => {
    const { file } = convert(
      editSettings((settings) => (settings.passes[0].stages[1].mapper = { type: 'SINE_LINEAR_OFFSET', args: { UAmp: 0.25, UFreq: 2 } })),
    );
    const tree = readW3dChunkTree(file.bytes) as { chunks: W3dChunkNode[] };
    const info = find(tree.chunks, ...MATERIAL, W3D_CHUNK.VERTEX_MATERIAL_INFO) as { payload: Uint8Array };
    const attributes = new DataView(info.payload.buffer, info.payload.byteOffset).getUint32(0, true);

    assert.strictEqual((attributes >>> 16) & 0xff, UV_MAPPER.LINEAR_OFFSET);
    assert.strictEqual((attributes >>> 8) & 0xff, UV_MAPPER.SINE_LINEAR_OFFSET);
    assert.strictEqual(readArgs(file.bytes, W3D_CHUNK.VERTEX_MAPPER_ARGS0), ARGS0);
    const mapper = parseUvMapper(UV_MAPPER.SINE_LINEAR_OFFSET, readArgs(file.bytes, W3D_CHUNK.VERTEX_MAPPER_ARGS1));

    assert.strictEqual(mapper.uAmplitude, 0.25);
    assert.strictEqual(mapper.uFrequency, 2);
  });

  test('a stage set to UV loses its mapper and its arguments chunk', () => {
    const { file } = convert(editSettings((settings) => (settings.passes[0].stages[0].mapper = { type: 'UV', args: {} })));

    assert.strictEqual(readArgs(file.bytes, W3D_CHUNK.VERTEX_MAPPER_ARGS0), undefined);
    assert.strictEqual(readArgs(file.bytes, W3D_CHUNK.VERTEX_MAPPER_ARGS1), ARGS1);
  });

  test('an emissive colour and an opacity change those values of the vertex material and keep its mappers', () => {
    const { set, result, file } = convert(
      editSettings((settings) => {
        settings.passes[0].vertexMaterial!.emissive = [1, 0.5, 0];
        settings.passes[0].vertexMaterial!.opacity = 0.5;
      }),
    );
    const [before] = readMesh(writeW3dChunkTree(set.model.chunks)).vertexMaterials;
    const [after] = readMesh(file.bytes).vertexMaterials;

    assert.deepStrictEqual(after.emissive, [1, 128 / 255, 0]);
    assert.strictEqual(after.opacity, 0.5);
    assert.deepStrictEqual({ ...after, emissive: before.emissive, opacity: before.opacity }, before);
    assert.ok(result.findings.some((line) => line.includes('emissive 255 128 0') && line.includes('opacity 0.5')));
  });

  test('a shader change writes those bytes of its entry alone', () => {
    const { set, file } = convert(
      editSettings((settings) => {
        settings.passes[0].shader!.srcBlend = 1;
        settings.passes[0].shader!.destBlend = 1;
        settings.passes[0].shader!.depthMask = 0;
      }),
    );
    const [before] = readMesh(writeW3dChunkTree(set.model.chunks)).shaders;
    const [after] = readMesh(file.bytes).shaders;

    assert.deepStrictEqual(after, { ...before, srcBlend: 1, destBlend: 1, depthMask: 0 });
  });

  test('a texture\'s clamping and animation add the TEXTURE_INFO it lacked, and its name is written', () => {
    const { file } = convert(
      editSettings((settings) => {
        Object.assign(settings.passes[0].stages[0].texture!, { name: 'Other.tga', clampU: true, animation: 1, frameCount: 4, frameRate: 8 });
      }),
    );
    const [texture] = readMesh(file.bytes).textures;

    assert.deepStrictEqual(texture, { name: 'Other.tga', attributes: 0x8, animation: 1, frameCount: 4, frameRate: 8, hasInfo: true });
  });

  test('mesh settings set the header flags, collision types, sort level and user text', () => {
    const { result, file } = convert(undefined, JSON.stringify({ ...exportedMesh(), hidden: true, castShadow: true, collision: ['physical', 'camera'], sortLevel: 2, userText: 'Key=Value' }));
    const { header } = readMesh(file.bytes);

    assert.strictEqual(header.attributes, 0x1000 | 0x8000 | 0x10 | 0x80);
    assert.strictEqual(header.sortLevel, 2);
    assert.strictEqual(header.userText, 'Key=Value');
    assert.ok(result.findings.some((line) => line.includes('hidden on')));
  });

  test('a mesh may switch between facing modes but not become a skin', () => {
    assert.strictEqual(readMesh(convert(undefined, { ...exportedMesh(), geometry: 'cameraOriented' }).file.bytes).header.attributes, 0x60000);
    const { result, file } = convert(undefined, { ...exportedMesh(), geometry: 'skin' });

    assert.strictEqual(file.isChanged, false);
    assert.ok(result.findings.some((line) => line.includes('skin')));
  });

  test('hostile settings are ignored with a message and never throw', () => {
    const { file, result } = convert(
      JSON.stringify({
        passes: [
          {
            vertexMaterial: { emissive: [1, 'x', 0], opacity: '1', shininess: null },
            shader: { destBlend: 300, srcBlend: -1 },
            stages: [{ mapper: { type: 'NOT_A_MAPPER' }, texture: { name: 'a'.repeat(5000) } }, { mapper: { type: 'ROTATE', args: { Speed: 'fast' } } }],
            fx: { properties: [{ name: 'x', type: 'float', value: 'no' }] },
          },
          'not a pass',
        ],
      }),
      { sortLevel: 1.5, collision: ['nothing'], geometry: {} },
    );

    assert.strictEqual(file.isChanged, false);
    assert.ok(result.findings.some((line) => line.includes('passes[0].vertexMaterial.emissive')));
    assert.ok(result.findings.some((line) => line.includes('passes[0].stages[0].mapper')));
    assert.ok(result.findings.some((line) => line.includes('sortLevel')));
    assert.strictEqual(convert('{not json').file.isChanged, false);
    assert.strictEqual(convert('x'.repeat(300 * 1024)).file.isChanged, false);
  });

  test('mapper names are read loosely and bounded', () => {
    assert.strictEqual(readMapperName(' linear-offset '), UV_MAPPER.LINEAR_OFFSET);
    assert.strictEqual(readMapperName('TYPE_12'), 12);
    assert.strictEqual(readMapperName('999'), undefined);
    assert.strictEqual(readReturnedMaterialSettings({ other: 1 }, []), undefined);
    assert.strictEqual(readReturnedMaterialSettings([1], []), undefined);
    const many = readReturnedMaterialSettings({ bigfs_w3d: { passes: Array.from({ length: 50 }, () => ({ stages: [{}, {}, {}, {}] })) } }, []);

    assert.strictEqual(many?.length, 4);
    assert.strictEqual(many?.[0].stages.length, 2);
  });

  test('a shader material\'s parameters are written by type, kept bytes for those unchanged and those unread', () => {
    const property = (type: number, name: string, value: Uint8Array) =>
      buildChunk(W3D_CHUNK.SHADER_MATERIAL_PROPERTY, concatBytes(encodeUints(type, name.length + 1), encodeName(name, name.length + 1), value));
    const header = new Uint8Array(37);

    header.set(encodeName('NormalMapped.fx', 16), 1);
    const bytes = buildChunk(
      0x000,
      buildChunk(
        W3D_CHUNK.SHADER_MATERIALS,
        buildChunk(
          W3D_CHUNK.SHADER_MATERIAL,
          concatBytes(
            buildChunk(W3D_CHUNK.SHADER_MATERIAL_HEADER, header),
            property(1, 'DiffuseTexture', concatBytes(encodeUints(6), encodeName('a.tga', 6))),
            property(5, 'DiffuseColor', encodeFloats(1, 1, 1, 1)),
            property(7, 'AlphaTestEnable', Uint8Array.of(0, 0, 0, 0)),
            property(2, 'CutShort', Uint8Array.of(1, 2)),
          ),
          true,
        ),
        true,
      ),
      true,
    );
    const tree = readW3dChunkTree(bytes) as { chunks: W3dChunkNode[] };
    const [fx] = readW3dMeshTables(tree.chunks[0]).fxMaterials;

    assert.deepStrictEqual(fx.properties.map((each) => each.value), ['a.tga', [1, 1, 1, 1], false]);
    const edited = editW3dMeshTables(tree.chunks[0], {
      fxMaterials: new Map([[0, { shader: 'Simple.fx', properties: [{ ...fx.properties[0], value: 'longer_name.tga' }, fx.properties[1], { name: 'BumpScale', type: 'float', value: 0.5 }] }]]),
    });
    const [after] = readW3dMeshTables(edited).fxMaterials;

    assert.strictEqual(after.shader, 'Simple.fx');
    assert.deepStrictEqual(after.properties.map((each) => [each.name, each.value]), [['DiffuseTexture', 'longer_name.tga'], ['DiffuseColor', [1, 1, 1, 1]], ['BumpScale', 0.5]]);
    const stored = (chunk: W3dChunkNode) => (chunk.isContainer ? chunk.children : []);
    const props = (node: W3dChunkNode) => stored(stored(stored(node)[0])[0]).filter((child) => child.id === W3D_CHUNK.SHADER_MATERIAL_PROPERTY);

    assert.strictEqual(props(edited)[1], props(tree.chunks[0])[1]);
    assert.strictEqual(props(edited).at(-1), props(tree.chunks[0]).at(-1), 'the parameter no reader takes is kept');
  });

  test('mapper text stored with the container bit reads as text and writes back byte for byte', () => {
    const bytes = writeW3dChunkTree(buildSet(true).model.chunks);
    const tree = readW3dChunkTree(bytes);

    assert.ok(!('error' in tree), 'error' in tree ? tree.error : '');
    assert.deepStrictEqual(writeW3dChunkTree(tree.chunks), bytes);
    const args = find(tree.chunks, ...MATERIAL, W3D_CHUNK.VERTEX_MAPPER_ARGS0);

    assert.ok(args && !args.isContainer && args.hasContainerBit);
    assert.deepStrictEqual(convert(JSON.stringify(exportedSettings()), undefined, true).file.bytes, bytes);
  });

  test('an edit of mapper text stored with the container bit keeps the bit', () => {
    const { file } = convert(editSettings((settings) => (settings.passes[0].stages[0].mapper!.args.UPerSec = 0.7)), undefined, true);
    const tree = readW3dChunkTree(file.bytes);

    assert.ok(!('error' in tree));
    const args = find(tree.chunks, ...MATERIAL, W3D_CHUNK.VERTEX_MAPPER_ARGS0);

    assert.ok(args && !args.isContainer && args.hasContainerBit);
    assert.strictEqual(readArgs(file.bytes, W3D_CHUNK.VERTEX_MAPPER_ARGS0), 'UPerSec=0.7\r\nVPerSec=0\r\nUScale=1\r\nVScale=1 ; keep this\r\nExtra=7');
  });

  test('an argument a stage lacks in the file is added to it, and the line endings stay', () => {
    const set = buildSet();
    const target = { container: 'UNIT_SKN', mesh: 'QUAD', material: 0, stage: 0 as const };
    const edited = setW3dUvMapper(set.model.chunks, target, (stored) => ({ ...stored, uScale: 3, vPerSecond: 0.5 }), { isMinimal: true });

    assert.ok(edited);
    assert.strictEqual(readArgs(writeW3dChunkTree(edited), W3D_CHUNK.VERTEX_MAPPER_ARGS0), 'UPerSec=0.3f\r\nVPerSec=0.5\r\nUScale=3\r\nVScale=1 ; keep this\r\nExtra=7');
  });
});
