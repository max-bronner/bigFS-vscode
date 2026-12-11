import * as assert from 'assert';
import { createToolRegistry } from '../../core/toolRegistry';
import { listW3dTextureNames } from '../../formats/w3d/listW3dTextureNames';
import { buildW3dScene } from '../../formats/w3d/w3dScene';
import { addFlatNormalMap } from '../../game/normalMaps/addFlatNormalMap';
import { resolveModelNormalMap } from '../../game/normalMaps/resolveModelNormalMap';
import { normalMappedModel, plainModel } from './textureModelFixtures';

const buildForEditor = async (bytes: Uint8Array, stem: string, files: Map<string, Uint8Array> = new Map()) =>
  buildW3dScene(
    bytes,
    addFlatNormalMap(async (name) => files.get(name.toLowerCase()), stem),
    createToolRegistry(),
  );

const getNormalMapStem = (scene: Awaited<ReturnType<typeof buildForEditor>>) => {
  const at = scene.meshes[0].draws?.[0].normalMap;

  return at === undefined ? undefined : scene.textureStems?.[at];
};

suite('The normal map editor on a model', () => {
  test('a normal map built from a diffuse is drawn as the normal map the model\'s material names, which it saves as when no material was known', async () => {
    const model = normalMappedModel('Brick.tga', 'Brick_Bump.tga');
    const reach = resolveModelNormalMap(listW3dTextureNames(model), 'brick.tga', false, 'art/textures/brick_nrm.tga', false);

    assert.deepStrictEqual(reach, { stem: 'brick_bump', isDrawn: true, normalMap: 'Brick_Bump.tga' });
    assert.strictEqual(getNormalMapStem(await buildForEditor(model, reach.stem)), 'brick_bump');
  });

  test('an edited normal map is drawn as itself on a model whose material names it', async () => {
    const model = normalMappedModel('Stone.tga', 'Stone_NRM.dds');
    const reach = resolveModelNormalMap(listW3dTextureNames(model), 'STONE_NRM.TGA', true, 'art/textures/stone_nrm.tga', true);

    assert.deepStrictEqual(reach, { stem: 'stone_nrm', isDrawn: true });
    assert.strictEqual(getNormalMapStem(await buildForEditor(model, reach.stem)), 'stone_nrm');
  });

  test('a target a material is known to name is kept over the model\'s own', () => {
    const model = normalMappedModel('Brick.tga', 'Brick_Bump.tga');

    assert.deepStrictEqual(
      resolveModelNormalMap(listW3dTextureNames(model), 'brick.tga', false, 'art/textures/brick_nrm.tga', true),
      { stem: 'brick_nrm', isDrawn: false },
    );
  });

  test('a model whose material is not normal-mapped draws no normal map, and is said to change nothing', async () => {
    const model = plainModel('Brick.tga');
    const reach = resolveModelNormalMap(listW3dTextureNames(model), 'brick.tga', false, 'art/textures/brick_nrm.tga', false);

    assert.deepStrictEqual(reach, { stem: 'brick_nrm', isDrawn: false });
    assert.strictEqual(getNormalMapStem(await buildForEditor(model, reach.stem)), undefined);
  });

  test('a normal map the load order holds is read as it is, not replaced by the flat one', async () => {
    const files = new Map<string, Uint8Array>();
    const load = addFlatNormalMap(async (name) => files.get(name), 'brick_nrm');
    const own = Uint8Array.of(1, 2, 3);

    assert.ok((await load('Brick_NRM.tga'))?.length, 'a missing TGA of the stem reads as a flat one');
    assert.strictEqual(await load('Brick_NRM.dds'), undefined, 'the DDS asked first is left missing');
    assert.strictEqual(await load('Other.tga'), undefined);
    files.set('Brick_NRM.tga', own);
    assert.strictEqual(await load('Brick_NRM.tga'), own);
  });
});
