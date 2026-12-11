import * as assert from 'assert';
import type { Uri } from 'vscode';
import { compressEar } from '../../formats/refpack/refpack';
import { listW3dTextureNames } from '../../formats/w3d/listW3dTextureNames';
import { createTextureModelIndex } from '../../formats/w3d/textureModelIndex';
import { createTextureModels } from '../../services/textureModels';
import type { TextureModelProgress } from '../../services/textureModels';
import { normalMappedModel, plainModel } from './textureModelFixtures';

const NEAR = { path: '/mod/art/textures/brick.tga' } as Uri;

const createModels = (): Map<string, Uint8Array> =>
  new Map([
    ['Wall.w3d', normalMappedModel('Brick.tga', 'Brick_NRM.tga')],
    ['shed.w3d', plainModel('ART\\Textures\\BRICK.DDS')],
    ['tower.w3d', normalMappedModel('Stone.tga', 'brick_nrm.dds')],
    ['tree.w3d', plainModel('Bark.tga')],
    ['packed.w3d', compressEar(normalMappedModel('Roof.tga', 'Roof_NRM.tga'))],
  ]);

suite('Models that draw a texture', () => {
  test('a W3D file names its texture table and its shader material textures, the normal map apart', () => {
    assert.deepStrictEqual(listW3dTextureNames(normalMappedModel('Brick.tga', 'Brick_NRM.tga')), [
      { textures: ['Brick.tga'], normalMap: 'Brick_NRM.tga' },
    ]);
    assert.deepStrictEqual(listW3dTextureNames(plainModel('Bark.tga')), [{ textures: ['Bark.tga'] }]);
    assert.deepStrictEqual(listW3dTextureNames(normalMappedModel('Brick.tga', 'Brick_NRM.tga').subarray(0, 40)), []);
  });

  test('a texture finds the models that draw it as a diffuse, by stem without casing, folder or extension', () => {
    const index = createTextureModelIndex();

    createModels().forEach((bytes, file) => index.add(file, bytes));

    assert.deepStrictEqual(index.find('brick.TGA'), [
      { file: 'shed.w3d', isTexture: true, isNormalMap: false, normalMaps: [] },
      { file: 'wall.w3d', isTexture: true, isNormalMap: false, normalMaps: ['Brick_NRM.tga'] },
    ]);
    assert.deepStrictEqual(index.find('bark.dds').map((model) => model.file), ['tree.w3d']);
  });

  test('a normal map finds the models whose material names it, and not those that draw another', () => {
    const index = createTextureModelIndex();

    createModels().forEach((bytes, file) => index.add(file, bytes));

    assert.deepStrictEqual(index.find('art/textures/BRICK_nrm.tga'), [
      { file: 'tower.w3d', isTexture: false, isNormalMap: true, normalMaps: [] },
      { file: 'wall.w3d', isTexture: false, isNormalMap: true, normalMaps: [] },
    ]);
    assert.deepStrictEqual(index.find('roof_nrm.tga').map((model) => model.file), ['packed.w3d']);
    assert.deepStrictEqual(index.find('stone_nrm.tga'), []);
    assert.deepStrictEqual(index.find('brickwork.tga'), []);
  });

  test('the search reads a load order once with its progress, skips a model that does not read, and reads again for a new key', async () => {
    const models = createModels();
    let key = 'one';
    const reads: string[] = [];
    const textureModels = createTextureModels({
      getKey: () => key,
      listModels: async () => [...models.keys(), 'missing.w3d', 'broken.w3d'],
      readModel: async (file) => {
        reads.push(file);
        if (file === 'broken.w3d') {
          throw new Error('unreadable');
        }
        return models.get(file);
      },
    });
    const progress: TextureModelProgress[] = [];

    const found = await textureModels.find('Brick.tga', NEAR, (each) => progress.push(each));

    assert.deepStrictEqual(found.map((model) => model.file), ['shed.w3d', 'wall.w3d']);
    assert.deepStrictEqual(progress[progress.length - 1], { done: 7, total: 7 });
    assert.strictEqual(reads.length, 7);

    await textureModels.find('Bark.tga', NEAR);
    assert.strictEqual(reads.length, 7, 'a second search reads nothing');

    key = 'two';
    models.delete('Wall.w3d');
    assert.deepStrictEqual((await textureModels.find('Brick.tga', NEAR)).map((model) => model.file), ['shed.w3d']);
  });
});
