import * as assert from 'assert';
import { readW3dChunkTree, writeW3dChunkTree } from '../../formats/w3d/w3dChunkTree';
import { readChunks } from '../../formats/w3d/w3dChunks';
import { readMeshMaterials } from '../../formats/w3d/w3dMaterialChunks';
import { parseW3d } from '../../formats/w3d/w3dTools';
import type { SceneMesh } from '../../formats/w3d/w3dScene';
import { setW3dMaterialValue } from '../../formats/w3d/writeMaterialValue';
import { applyMaterialValue, listMaterialValues } from '../../webview/preview/listMaterialValues';
import { buildChunk, concatBytes, encodeFloats, encodeName, encodeUints } from './w3dSynth';

const fxMaterial = (...properties: [number, string, Uint8Array][]) => {
  const header = new Uint8Array(37);

  header[0] = 1;
  header.set(encodeName('NormalMapped.fx', 32), 1);

  return buildChunk(
    0x050,
    buildChunk(
      0x051,
      concatBytes(
        buildChunk(0x052, header),
        ...properties.map(([type, name, value]) =>
          buildChunk(0x053, concatBytes(encodeUints(type, name.length + 1), encodeName(name, name.length + 1), value)),
        ),
      ),
      true,
    ),
    true,
  );
};

const vertexMaterial = (diffuse: number[], opacity = 1, ambient = [0, 0, 0]) => {
  const info = new Uint8Array(32);

  info.set(ambient, 4);
  info.set(diffuse, 8);
  new DataView(info.buffer).setFloat32(24, opacity, true);
  return buildChunk(0x02a, buildChunk(0x02b, buildChunk(0x02d, info), true), true);
};

const shaders = (primaryGradient: number) => {
  const bytes = new Uint8Array(16);

  bytes[0] = 3;
  bytes[1] = 1;
  bytes[5] = primaryGradient;
  bytes[7] = 1;
  bytes[8] = 1;
  return buildChunk(0x029, bytes);
};

const textures = buildChunk(0x030, buildChunk(0x031, buildChunk(0x032, encodeName('A.tga', 6)), true), true);

const buildMesh = (...chunks: Uint8Array[]) => {
  const header = new Uint8Array(116);
  const view = new DataView(header.buffer);

  header.set(encodeName('BODY', 16), 8);
  header.set(encodeName('UNIT', 16), 24);
  view.setUint32(40, 2, true);
  view.setUint32(44, 4, true);
  return buildChunk(
    0x000,
    concatBytes(
      buildChunk(0x01f, header),
      buildChunk(0x002, encodeFloats(0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0)),
      buildChunk(0x020, concatBytes(encodeUints(0, 1, 2, 0), encodeFloats(0, 0, 1, 0), encodeUints(1, 3, 2, 0), encodeFloats(0, 0, 1, 0))),
      ...chunks,
    ),
    true,
  );
};

const fxPass = buildChunk(0x038, buildChunk(0x03f, encodeUints(0)), true);
const colour = (...channels: number[]) => encodeFloats(...channels);
const normalMapped = (ambient?: number) =>
  buildMesh(
    fxMaterial(
      [5, 'SpecularColor', colour(0.25, 0.5, 0.75, 0.5)],
      [2, 'SpecularExponent', encodeFloats(80)],
      ...(ambient === undefined ? [] : ([[5, 'AmbientColor', colour(ambient, ambient, ambient, 0)]] as [number, string, Uint8Array][])),
    ),
    fxPass,
  );

const readTree = (bytes: Uint8Array) => {
  const tree = readW3dChunkTree(bytes);

  if ('error' in tree) {
    throw new Error(tree.error);
  }
  return tree.chunks;
};

const TARGET = { container: 'UNIT', mesh: 'BODY', material: 0 } as const;

suite('W3D material values', () => {
  test("a shader material's AmbientColor scales the preview's ambient against the shipped 0.4", () => {
    const [none, shipped, dark] = [undefined, 0.4, 0].map((ambient) => parseW3d(normalMapped(ambient)).meshes[0].draws[0].surface.ambient);

    const near = (found: readonly number[], wanted: number) => found.every((channel) => Math.abs(channel - wanted) < 1e-6);

    assert.deepStrictEqual(none, [1, 1, 1]);
    assert.ok(near(shipped, 1));
    assert.ok(near(dark, 0));
    assert.ok(near(parseW3d(normalMapped(0.8)).meshes[0].draws[0].surface.ambient, 2));
  });

  test('GRADIENT_ADD adds the lit colour, and the usual modulate does not', () => {
    const draw = (gradient: number) =>
      parseW3d(buildMesh(shaders(gradient), textures, vertexMaterial([255, 255, 255]), buildChunk(0x038, concatBytes(buildChunk(0x03a, encodeUints(0)), buildChunk(0x048, buildChunk(0x049, encodeUints(0)), true)), true))).meshes[0].draws[0];

    assert.strictEqual(draw(2).surface.addsLighting, true);
    assert.strictEqual(draw(1).surface.addsLighting, false);
  });

  test('a vertex material colour and opacity are written, and nothing else changes', () => {
    const bytes = buildMesh(vertexMaterial([10, 20, 30], 1));
    const chunks = readTree(bytes);
    const coloured = setW3dMaterialValue(chunks, { ...TARGET, table: 'vertex', name: 'diffuse' }, [1, 0.5, 0]);
    const faded = setW3dMaterialValue(coloured ?? [], { ...TARGET, table: 'vertex', name: 'opacity' }, [0.25]);
    const written = writeW3dChunkTree(faded ?? []);
    const [material] = readMeshMaterials(readChunks(readChunks(written)[0].payload)).vertexMaterials;

    assert.deepStrictEqual(material.diffuse.map((channel) => Math.round(channel * 255)), [255, 128, 0]);
    assert.strictEqual(material.opacity, 0.25);
    const back = setW3dMaterialValue(readTree(written), { ...TARGET, table: 'vertex', name: 'diffuse' }, [10 / 255, 20 / 255, 30 / 255]);
    const restored = setW3dMaterialValue(back ?? [], { ...TARGET, table: 'vertex', name: 'opacity' }, [1]);

    assert.deepStrictEqual(Buffer.from(writeW3dChunkTree(restored ?? [])), Buffer.from(bytes));
  });

  test('a shader material parameter is written in place, its alpha and the other parameters kept', () => {
    const bytes = normalMapped(0.4);
    const edited = setW3dMaterialValue(readTree(bytes), { ...TARGET, table: 'fx', name: 'specularcolor' }, [1, 0, 0.5]);
    const withExponent = setW3dMaterialValue(edited ?? [], { ...TARGET, table: 'fx', name: 'SpecularExponent' }, [12]);
    const [fx] = readMeshMaterials(readChunks(readChunks(writeW3dChunkTree(withExponent ?? []))[0].payload)).fxMaterials;

    assert.deepStrictEqual(fx.properties.get('specularcolor'), [1, 0, 0.5, 0.5]);
    assert.strictEqual(fx.properties.get('specularexponent'), 12);
    assert.deepStrictEqual(fx.properties.get('ambientcolor'), [0.4000000059604645, 0.4000000059604645, 0.4000000059604645, 0]);
    assert.strictEqual(writeW3dChunkTree(withExponent ?? []).length, bytes.length);
  });

  test('a value the file has no place for is refused, not invented', () => {
    const chunks = readTree(normalMapped());

    assert.strictEqual(setW3dMaterialValue(chunks, { ...TARGET, table: 'fx', name: 'BumpScale' }, [2]), undefined);
    assert.strictEqual(setW3dMaterialValue(chunks, { ...TARGET, table: 'fx', name: 'SpecularColor' }, [1, 2, 3, 4, 5]), undefined);
    assert.strictEqual(setW3dMaterialValue(chunks, { ...TARGET, material: 3, table: 'fx', name: 'SpecularColor' }, [1]), undefined);
    assert.strictEqual(setW3dMaterialValue(chunks, { ...TARGET, mesh: 'OTHER', table: 'fx', name: 'SpecularColor' }, [1]), undefined);
    assert.strictEqual(setW3dMaterialValue(chunks, { ...TARGET, table: 'fx', name: 'SpecularExponent' }, [Number.NaN]), undefined);
  });

  test('the page lists a material once and changes every draw of it in place', () => {
    const [draw] = parseW3d(normalMapped(0.4)).meshes[0].draws;
    const second = structuredClone(draw);
    const meshes = [{ name: 'BODY', container: 'UNIT', draws: [draw, second] }] as unknown as SceneMesh[];
    const [listed] = listMaterialValues(meshes);

    assert.deepStrictEqual(listed.fields.map((field) => field.name), ['SpecularColor', 'SpecularExponent', 'AmbientColor']);
    assert.strictEqual(listed.draws.length, 2);
    applyMaterialValue(listed, listed.fields[1], [200]);
    applyMaterialValue(listed, listed.fields[2], [0, 0, 0]);
    assert.ok(listed.draws.every((each) => each.surface.shininess === 200 && each.surface.ambient[0] === 0));
  });

  test('a vertex material edit moves the colours the vertex colours stand for', () => {
    const mesh = buildMesh(vertexMaterial([255, 255, 255], 1, [255, 255, 255]), buildChunk(0x038, concatBytes(buildChunk(0x039, encodeUints(0)), buildChunk(0x03b, new Uint8Array(16).fill(255))), true));
    const [draw] = parseW3d(mesh).meshes[0].draws;
    const [listed] = listMaterialValues([{ name: 'BODY', container: 'UNIT', draws: [draw] }] as unknown as SceneMesh[]);

    assert.ok(draw.surface.vertexColour?.diffuse);
    applyMaterialValue(listed, listed.fields.find((field) => field.name === 'diffuse') ?? listed.fields[0], [0, 0, 0]);
    assert.strictEqual(draw.surface.vertexColour?.diffuse, false);
    assert.strictEqual(draw.surface.vertexColour?.ambient, true);
  });
});
