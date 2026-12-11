import * as assert from 'assert';
import * as path from 'path';
import { buildSync } from 'esbuild';
import type { MapTextureClass } from '../../formats/map/mapBlendTiles';
import { readTerrainClassType } from '../../game/terrain/terrainTypeImport';
import { MAX_REFERENCE_TEXTURES, findTextureEditTarget, listClassTextures } from '../../features/map/findTextureEditTarget';
import type { TerrainTextureFiles } from '../../features/map/findTextureEditTarget';
import type { FromPreviewPage } from '../../webview/preview/protocol';

const uri = (at: string) => ({ path: at, toString: () => `bigfs:${at}` }) as never;

const textureClass = (name: string): MapTextureClass => ({ firstTile: 0, tileCount: 4, width: 2, name });

const files: TerrainTextureFiles = {
  readTerrainBlock: async (name) =>
    ({
      grassa: ['  Texture = TGrass01.tga', '  Class = Type Grass NEXT Region The_Shire'],
      rockb: ['  Texture = TRock01.tga'],
      rockcopy: ['  Texture = TRock01.tga'],
      mudc: ['  Texture = TMud01.tga'],
      dirtd: ['  Texture = TDirt01.tga'],
    })[name.toLowerCase()],
  findUri: async (gamePath) => (/tmud01/i.test(gamePath) ? undefined : uri(`/rotwk/terrain.big/${gamePath}`)),
};

suite('Terrain textures from the map editor', () => {
  test('the texture preview offers no texture editor: the page posts no editTexture', () => {
    const isOffered: Extract<FromPreviewPage, { kind: 'editTexture' }> extends never ? false : true = false;
    const [bundle] = buildSync({
      entryPoints: [path.join(__dirname, '../../../src/webview/preview/main.ts')],
      bundle: true,
      format: 'iife',
      platform: 'browser',
      write: false,
      logLevel: 'silent',
    }).outputFiles;

    assert.strictEqual(isOffered, false);
    assert.ok(!/["']editTexture["']/.test(bundle.text), 'the page bundle posts editTexture');
    assert.ok(bundle.text.includes('editImage'), 'the page bundle is the preview page');
  });

  test('Edit texture… opens the class\'s texture as the load order gives it, the map\'s other textures as references, each once', async () => {
    const target = await findTextureEditTarget(
      [textureClass('RockB'), textureClass('GrassA'), textureClass('MudC'), textureClass('RockCopy'), textureClass('grassa'), textureClass('DirtD'), textureClass('Gone')],
      'GrassA',
      files,
    );

    assert.ok(typeof target !== 'string');
    assert.deepStrictEqual(
      [target.texture.toString(), target.references.map(String)],
      [
        'bigfs:/rotwk/terrain.big/art/terrain/TGrass01.tga',
        ['bigfs:/rotwk/terrain.big/art/terrain/TRock01.tga', 'bigfs:/rotwk/terrain.big/art/terrain/TDirt01.tga'],
      ],
    );
  });

  test('Edit texture… says why a class whose texture is missing cannot be opened', async () => {
    assert.deepStrictEqual(
      await Promise.all(['MudC', 'Gone'].map((name) => findTextureEditTarget([textureClass(name)], name, files))),
      [
        'MudC cannot be opened in the texture editor: art/terrain/TMud01.tga is not in the load order',
        'Gone cannot be opened in the texture editor: terrain type Gone is not in terrain.ini',
      ],
    );
  });

  test('the references are the map\'s first textures, at most the editor opens with', async () => {
    const many = Array.from({ length: MAX_REFERENCE_TEXTURES + 5 }, (_, at) => textureClass(`Type${at}`));
    const target = await findTextureEditTarget(many, 'Type0', {
      readTerrainBlock: async (name) => [`Texture = ${name}.tga`],
      findUri: async (gamePath) => uri(`/mod/${gamePath}`),
    });

    assert.ok(typeof target !== 'string');
    assert.strictEqual(target.references.length, MAX_REFERENCE_TEXTURES);
    assert.strictEqual(target.references[0].toString(), 'bigfs:/mod/art/terrain/Type1.tga');
    assert.deepStrictEqual(
      (await listClassTextures([textureClass('RockB'), textureClass('RockCopy'), textureClass('MudC')], files)).map((entry) => entry.name),
      ['RockB'],
    );
  });

  test('a copy of a terrain type keeps the Type its Class gives', () => {
    assert.deepStrictEqual(
      [
        readTerrainClassType(['  Texture = TRock01.tga', '  Class = Type Rock NEXT Region Mordor']),
        readTerrainClassType(['  class = type snow']),
        readTerrainClassType(['; Class = Type Rock', '  Texture = TA.tga']),
        readTerrainClassType(['  Class = Type Lava']),
      ],
      ['Rock', 'Snow', undefined, undefined],
    );
  });
});
