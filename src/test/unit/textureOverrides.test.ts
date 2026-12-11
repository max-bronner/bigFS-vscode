import * as assert from 'assert';
import * as path from 'path';
import * as vm from 'vm';
import { buildSync } from 'esbuild';
import { createToolRegistry } from '../../core/toolRegistry';
import { encodeTga } from '../../formats/texture/textureEncode';
import type { RgbaImage } from '../../formats/texture/textureTools';
import { loadSceneDraws } from '../../formats/w3d/w3dSceneDraws';
import type { SceneTexture } from '../../formats/w3d/w3dSceneDraws';
import type { W3dMesh } from '../../formats/w3d/w3dTools';
import { listDrawnStems } from '../../features/map/listDrawnStems';
import { createTextureOverrides } from '../../services/textureOverrides';

const image = (value: number): RgbaImage => ({ width: 1, height: 1, pixels: Uint8Array.of(value, value, value, 255) });

const createPage = (stems: string[]) => {
  const shown: [string, number | undefined][] = [];

  return {
    shown,
    watcher: { draws: (stem: string) => stems.includes(stem), show: (stem: string, sent: RgbaImage | undefined) => shown.push([stem, sent?.pixels[0]]) },
    stems,
  };
};

interface UploadModule {
  uploadTextures(gl: unknown, scene: { textures: SceneTexture[]; textureStems?: string[] }): unknown[];
  overrideTexture(gl: unknown, stem: string, image: SceneTexture | undefined): boolean;
}

const loadUploads = (): UploadModule => {
  const [bundle] = buildSync({
    entryPoints: [path.join(__dirname, '../../../src/webview/shared/uploadTextures.ts')],
    bundle: true,
    format: 'cjs',
    platform: 'neutral',
    write: false,
  }).outputFiles;
  const module = { exports: {} };

  vm.runInNewContext(bundle.text, { module, exports: module.exports, Uint8Array, Map, Set, WeakMap, Promise });
  return module.exports as UploadModule;
};

const createContext = () => {
  const written: number[] = [];
  let bound: unknown;
  const known: Record<string, unknown> = {
    createTexture: () => ({}),
    isTexture: () => true,
    bindTexture: (_: unknown, texture: unknown) => (bound = texture),
    texImage2D: (...args: unknown[]) => written.push((args[8] as Uint8Array)[0]),
  };

  return {
    written,
    getBound: () => bound,
    gl: new Proxy(known, { get: (target, name: string) => target[name] ?? (() => undefined) }),
  };
};

suite('Texture overrides', () => {
  test('an override reaches the pages that draw its texture and no other', () => {
    const overrides = createTextureOverrides();
    const drawing = createPage(['hut_nm']);
    const other = createPage(['tgrass_nrm']);

    overrides.watch(drawing.watcher);
    overrides.watch(other.watcher);
    overrides.set('art/textures/Hut_NM.dds', image(9));
    overrides.clear('Hut_NM.tga');

    assert.deepStrictEqual(drawing.shown, [['hut_nm', 9], ['hut_nm', undefined]], 'set, then given back, by stem whatever the folder and extension');
    assert.deepStrictEqual(other.shown, []);
  });

  test('a page sent the texture later is shown the override it now draws', () => {
    const overrides = createTextureOverrides();
    const page = createPage([]);
    const watch = overrides.watch(page.watcher);

    overrides.set('art/terrain/tgrass_nrm.tga', image(5));
    assert.deepStrictEqual(page.shown, []);
    page.stems.push('tgrass_nrm');
    watch.showHeld();
    assert.deepStrictEqual(page.shown, [['tgrass_nrm', 5]]);
    watch.dispose();
    overrides.set('art/terrain/tgrass_nrm.tga', image(6));
    assert.strictEqual(page.shown.length, 1, 'a closed page is sent nothing');
  });

  test('a texture written is read again by the pages that draw it and reload, and by no other', () => {
    const overrides = createTextureOverrides();
    const reloaded: string[] = [];
    const drawing = createPage(['tgrass01']);
    const other = createPage(['trock01']);

    overrides.watch({ ...drawing.watcher, reload: (stem) => reloaded.push(`drawing ${stem}`) });
    overrides.watch({ ...other.watcher, reload: (stem) => reloaded.push(`other ${stem}`) });
    overrides.watch(createPage(['tgrass01']).watcher);
    overrides.noteWritten('C:/mods/MyMod/art/terrain/TGrass01.tga');

    assert.deepStrictEqual(reloaded, ['drawing tgrass01']);
  });

  test("a model's scene names each texture by the stem of its file, and a bump map by none", async () => {
    const mesh = {
      draws: [
        { pass: 0, texture: { name: 'Hut.tga', clampU: false, clampV: false }, normalMap: 'Hut_NM.tga', surface: {} },
        { pass: 1, texture: { name: 'Water.tga', clampU: false, clampV: false }, surface: { bumpOffset: true } },
      ],
    } as unknown as W3dMesh;
    const tga = Buffer.from(encodeTga(image(7), true));
    const { textureStems } = await loadSceneDraws([mesh], async (name) => (/\.tga$/i.test(name) ? tga : undefined), createToolRegistry());

    assert.deepStrictEqual(textureStems, ['hut', 'hut_nm', '']);
  });

  test('a page rewrites the uploads of the stem overridden, and those uploaded later, and gives them back', () => {
    const { uploadTextures, overrideTexture } = loadUploads();
    const { gl, written } = createContext();
    const own = image(1);

    uploadTextures(gl, { textures: [own, image(2)], textureStems: ['hut_nm', 'hut'] });
    assert.strictEqual(overrideTexture(gl, 'hut_nm', image(50)), true);
    assert.strictEqual(overrideTexture(gl, 'roof', image(60)), false, 'a page that draws no such texture changes nothing');
    uploadTextures(gl, { textures: [image(3)], textureStems: ['hut_nm'] });
    overrideTexture(gl, 'hut_nm', undefined);

    assert.deepStrictEqual(written, [1, 2, 50, 50, 1, 3]);
  });

  test("the map's 3D view draws a texture class's file and the _nrm beside it, and an object's textures", () => {
    assert.deepStrictEqual(
      listDrawnStems({ kind: 'terrainTexture', textureClass: 0, name: 'GrassRhun01', path: 'art/terrain/TGras_Rhu01.tga', bytes: undefined, missing: undefined }),
      ['tgras_rhu01', 'tgras_rhu01_nrm'],
    );
    assert.deepStrictEqual(
      listDrawnStems({ kind: 'objectModel', template: 'Hut', notes: [], model: { textureStems: ['hut', ''] } as never }),
      ['hut'],
    );
  });
});
