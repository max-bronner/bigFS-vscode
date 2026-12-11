import * as assert from 'assert';
import { encodeDds, encodeTga } from '../../formats/texture/textureEncode';
import { decodeTga, readDdsLayout } from '../../formats/texture/textureTools';
import type { RgbaImage } from '../../formats/texture/textureTools';
import { buildNormalMap, DEFAULT_NORMAL_MAP_SETTINGS } from '../../game/normalMaps/buildNormalMap';
import type { NormalMapSettings } from '../../game/normalMaps/buildNormalMap';
import { editNormalMap, KEEP_NORMAL_MAP } from '../../game/normalMaps/editNormalMap';
import { encodeNormalMap } from '../../game/normalMaps/encodeNormalMap';
import { listNormalMapMaterials } from '../../game/normalMaps/listNormalMapMaterials';
import { getNormalMapConvention } from '../../game/normalMaps/normalMapConventions';
import { resolveNormalMapTarget } from '../../game/normalMaps/resolveNormalMapTarget';

const MODEL = getNormalMapConvention('model');
const TERRAIN = getNormalMapConvention('terrain');
const SHARP: NormalMapSettings = { ...DEFAULT_NORMAL_MAP_SETTINGS, broadShare: 0, fineRadius: 0, wraps: false, strength: 1 };

const createHeights = (width: number, height: number, heightAt: (x: number, y: number) => number): RgbaImage => {
  const pixels = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const value = Math.round(heightAt(x, y));

      pixels.set([value, value, value, 255], (y * width + x) * 4);
    }
  }
  return { width, height, pixels };
};

const texel = ({ width, pixels }: RgbaImage, x: number, y: number) => [...pixels.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];

const toByte = (value: number) => Math.round((value * 0.5 + 0.5) * 255);

suite('Normal maps', () => {
  test('a ramp rising to the right tilts every normal left, by atan of the slope times the strength', () => {
    const ramp = createHeights(5, 5, (x) => x * 51);
    const built = buildNormalMap(ramp, { ...SHARP, strength: 2 }, MODEL);
    const length = Math.hypot(0.4, 1);

    assert.deepStrictEqual(texel(built, 2, 2), [toByte(-0.4 / length), 128, toByte(1 / length), 255]);
  });

  test('a ramp rising down the image writes green as each convention reads it', () => {
    const ramp = createHeights(5, 5, (_, y) => y * 51);
    const up = (0.2 * 1) / Math.hypot(0.2, 1);

    assert.strictEqual(texel(buildNormalMap(ramp, SHARP, TERRAIN), 2, 2)[1], toByte(up), 'the terrain reads green as up the image');
    assert.strictEqual(texel(buildNormalMap(ramp, SHARP, MODEL), 2, 2)[1], toByte(-up), 'NormalMapped.fx reads green as down the image');
    assert.strictEqual(texel(buildNormalMap(ramp, { ...SHARP, flipGreen: true }, MODEL), 2, 2)[1], toByte(up), 'flipped, the other way');
  });

  test("blue holds the normal's z on a model, the highlight mask on the terrain", () => {
    const flat = createHeights(3, 3, () => 100);

    assert.deepStrictEqual(texel(buildNormalMap(flat, SHARP, MODEL), 1, 1), [128, 128, 255, 255]);
    assert.deepStrictEqual(texel(buildNormalMap(flat, { ...SHARP, specular: 0.98 }, TERRAIN), 1, 1), [128, 128, 250, 255]);
  });

  test('a tiling texture wraps at its edges, a single one does not', () => {
    const edge = createHeights(4, 4, (x) => (x === 3 ? 255 : 0));
    const wrapped = buildNormalMap(edge, { ...SHARP, wraps: true }, MODEL);
    const clamped = buildNormalMap(edge, { ...SHARP, wraps: false }, MODEL);

    assert.ok(texel(wrapped, 0, 1)[0] > 128, 'the left edge leans away from the right edge it meets');
    assert.strictEqual(texel(clamped, 0, 1)[0], 128, 'without wrapping the left edge stays flat');
  });

  test('an edit scales every tilt and renormalises it', () => {
    const tilted = buildNormalMap(createHeights(5, 5, (x) => x * 51), { ...SHARP, strength: 2 }, MODEL);
    const doubled = editNormalMap(tilted, { ...KEEP_NORMAL_MAP, strength: 2 }, MODEL);
    const flattened = editNormalMap(tilted, { ...KEEP_NORMAL_MAP, strength: 0 }, MODEL);
    const [x, , z] = texel(doubled, 2, 2).map((byte) => (byte / 255) * 2 - 1);

    assert.ok(Math.abs(x / z - -0.8) < 0.02, `x/z is ${x / z}`);
    assert.ok(Math.abs(Math.hypot(x, z) - 1) < 0.01, 'still a unit normal');
    assert.deepStrictEqual(texel(flattened, 2, 2).slice(0, 3), [128, 128, 255]);
  });

  test("an edit flips green and keeps the terrain's highlight mask and the alpha", () => {
    const map: RgbaImage = { width: 1, height: 1, pixels: Uint8Array.of(140, 200, 77, 31) };

    assert.deepStrictEqual(texel(editNormalMap(map, { ...KEEP_NORMAL_MAP, flipGreen: true }, TERRAIN), 0, 0), [140, 55, 77, 31]);
  });

  test('detail built from the diffuse adds its tilt to the normal map', () => {
    const flat: RgbaImage = { width: 5, height: 5, pixels: new Uint8Array(100).map((_, at) => [128, 128, 255, 255][at % 4]) };
    const detail = buildNormalMap(createHeights(5, 5, (x) => x * 51), SHARP, MODEL);
    const laid = editNormalMap(flat, { ...KEEP_NORMAL_MAP, detail, detailAmount: 1 }, MODEL);

    assert.ok(texel(laid, 2, 2)[0] < 128, 'the detail leans the flat map left');
    assert.strictEqual(texel(editNormalMap(flat, { ...KEEP_NORMAL_MAP, detail, detailAmount: 0 }, MODEL), 2, 2)[0], 128);
  });

  test('a terrain texture saves its normal map beside it as <stem>_nrm.tga', () => {
    assert.deepStrictEqual(resolveNormalMapTarget({ texturePath: 'art/terrain/TGrass_Rhu01.dds', isNormalMap: false }), {
      kind: 'terrain',
      gamePath: 'art/terrain/TGrass_Rhu01_nrm.tga',
    });
    assert.deepStrictEqual(resolveNormalMapTarget({ texturePath: 'art/terrain/TGrass_Rhu01_nrm.tga', isNormalMap: true }), {
      kind: 'terrain',
      gamePath: 'art/terrain/TGrass_Rhu01_nrm.tga',
    });
  });

  test("a model material saves under its NormalMap's name, where the load order holds it or beside the diffuse", () => {
    assert.deepStrictEqual(
      resolveNormalMapTarget({ texturePath: 'art/textures/hut.tga', isNormalMap: false, material: { normalMap: 'Hut_NM.tga' } }),
      { kind: 'model', gamePath: 'art/textures/Hut_NM.tga' },
    );
    assert.deepStrictEqual(
      resolveNormalMapTarget({
        texturePath: 'art/textures/hut.tga',
        isNormalMap: false,
        material: { normalMap: 'Hut_NM.tga', normalMapPath: 'art/compiledtextures/hu/hut_nm.dds' },
      }),
      { kind: 'model', gamePath: 'art/compiledtextures/hu/hut_nm.dds' },
    );
  });

  test('a material that is not normal-mapped, or none known, is said to take nothing from the texture alone', () => {
    assert.deepStrictEqual(resolveNormalMapTarget({ texturePath: 'art/textures/hut.tga', isNormalMap: false, material: {} }), {
      kind: 'model',
      gamePath: 'art/textures/hut_nrm.tga',
      unused: 'notNormalMapped',
    });
    assert.strictEqual(resolveNormalMapTarget({ texturePath: 'art/textures/hut.dds', isNormalMap: false }).unused, 'unnamed');
  });

  test('a save is encoded like the file there now, else as a 24-bit TGA', () => {
    const image = createHeights(4, 4, () => 128);
    const fresh = encodeNormalMap('art/terrain/a_nrm.tga', image);

    assert.strictEqual(fresh.content[16], 24, '24 bits a pixel');
    assert.strictEqual(decodeTga(fresh.content).levels[0].width, 4);
    assert.strictEqual(encodeNormalMap('art/terrain/a_nrm.tga', image, encodeTga(image, true)).content[16], 32);
    assert.strictEqual(readDdsLayout(encodeNormalMap('art/textures/a_nm.dds', image, encodeDds(image, 'DXT5', 2)).content).format, 'DXT5');
  });

  test("a model's materials are listed once each with the meshes drawn with them", () => {
    const draw = (texture: string, normalMap?: string) => ({ texture: { name: texture }, normalMap }) as never;

    assert.deepStrictEqual(
      listNormalMapMaterials([
        { name: 'WALL', draws: [draw('hut.tga', 'hut_nm.tga')] },
        { name: 'ROOF', draws: [draw('hut.tga', 'hut_nm.tga'), draw('straw.tga')] },
      ]),
      [
        { diffuse: 'hut.tga', normalMap: 'hut_nm.tga', meshes: ['WALL', 'ROOF'] },
        { diffuse: 'straw.tga', normalMap: undefined, meshes: ['ROOF'] },
      ],
    );
  });
});
