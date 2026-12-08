import * as assert from 'assert';
import { getModelGamePath } from '../../features/modelBridge/prepareModelWork';
import { findChangedTextures } from '../../game/modelExchange/findChangedTextures';
import { gatherModelSet } from '../../game/modelExchange/gatherModelSet';
import { listContextNames } from '../../game/modelExchange/listContextNames';
import { planModelWrites } from '../../game/modelExchange/planModelWrites';
import { buildChunk, concatBytes, encodeFloats, encodeName, encodeUints, meshHeader, pivot, triangle } from './w3dSynth';

const buildSkeleton = (name: string) =>
  buildChunk(
    0x100,
    concatBytes(
      buildChunk(0x101, concatBytes(encodeUints(0), encodeName(name, 16), encodeUints(2), encodeFloats(0, 0, 0))),
      buildChunk(0x102, concatBytes(pivot('ROOTTRANSFORM', 0xffffffff, [0, 0, 0]), pivot('ARM', 0, [0, 0, 1]))),
    ),
    true,
  );

const buildModel = (container: string, hierarchy: string, texture: string, extra: Uint8Array[] = []) =>
  concatBytes(
    ...extra,
    buildChunk(
      0x000,
      concatBytes(
        buildChunk(0x01f, meshHeader('BODY', container)),
        buildChunk(0x002, encodeFloats(0, 0, 0, 1, 0, 0, 0, 1, 0)),
        buildChunk(0x020, triangle(0, 1, 2)),
        buildChunk(0x030, buildChunk(0x031, buildChunk(0x032, encodeName(texture, texture.length + 1)), true), true),
      ),
      true,
    ),
    buildChunk(
      0x700,
      concatBytes(
        buildChunk(0x701, concatBytes(encodeUints(0, 1), encodeName(container, 16), encodeName(hierarchy, 16))),
        buildChunk(
          0x702,
          concatBytes(
            buildChunk(0x703, concatBytes(encodeUints(1), encodeFloats(0))),
            buildChunk(0x704, concatBytes(encodeUints(1), encodeName(`${container}.BODY`, 32))),
          ),
          true,
        ),
      ),
      true,
    ),
  );

const buildClip = (name: string, hierarchy: string) =>
  buildChunk(
    0x200,
    concatBytes(
      buildChunk(0x201, concatBytes(encodeUints(0), encodeName(name, 16), encodeName(hierarchy, 16), encodeUints(10, 30))),
      buildChunk(0x203, encodeUints(0, 1)),
    ),
    true,
  );

const GAME = new Map<string, Uint8Array>([
  ['unit_skn.w3d', buildModel('UNIT_SKN', 'UNIT_SKL', 'UnitSkin.tga')],
  ['unit_skl.w3d', buildSkeleton('UNIT_SKL')],
  ['unit_idla.w3d', buildClip('UNIT_IDLA', 'UNIT_SKL')],
  ['unit_atka.w3d', buildClip('UNIT_ATKA', 'UNIT_SKL')],
  ['unit_dam.w3d', buildModel('UNIT_DAM', 'UNIT_SKL', 'UnitDamaged.tga')],
  ['unit_other.w3d', buildClip('UNIT_OTHER', 'OTHER_SKL')],
  ['other_skl.w3d', buildSkeleton('OTHER_SKL')],
  ['unitskin.dds', new Uint8Array([1])],
  ['unitskin.tga', new Uint8Array([2])],
  ['unitdamaged.tga', new Uint8Array([3])],
]);

const SOURCES = {
  listNames: async () => new Set(GAME.keys()),
  readFile: async (file: string) => GAME.get(file),
};

suite('Model exchange', () => {
  test('a skin gathers its skeleton, the clips of its skeleton only, its sibling and the textures, DDS first', async () => {
    const set = await gatherModelSet('unit_skn.w3d', GAME.get('unit_skn.w3d')!, SOURCES);

    assert.strictEqual(set.model, 'unit_skn.w3d');
    assert.strictEqual(set.skeleton, 'unit_skl.w3d');
    assert.strictEqual(set.hasOwnSkeleton, false);
    assert.deepStrictEqual(set.clips, [
      { file: 'unit_atka.w3d', clip: 'UNIT_ATKA' },
      { file: 'unit_idla.w3d', clip: 'UNIT_IDLA' },
    ]);
    assert.deepStrictEqual(set.siblings, ['unit_dam.w3d']);
    assert.deepStrictEqual(set.textures, [
      { name: 'unitskin.tga', file: 'unitskin.dds' },
      { name: 'unitdamaged.tga', file: 'unitdamaged.tga' },
    ]);
  });

  test('an opened clip gathers the model drawn on its skeleton, with the clip in the set', async () => {
    const set = await gatherModelSet('unit_idla.w3d', GAME.get('unit_idla.w3d')!, SOURCES);

    assert.strictEqual(set.model, 'unit_dam.w3d');
    assert.deepStrictEqual(set.siblings, ['unit_skn.w3d']);
    assert.deepStrictEqual(
      set.clips.map((clip) => clip.file),
      ['unit_atka.w3d', 'unit_idla.w3d'],
    );
  });

  test('a model holding its own hierarchy has no skeleton file, and a texture no file answers is listed missing', async () => {
    const own = buildModel('TOWER', 'TOWER', 'Gone.tga', [buildSkeleton('TOWER')]);
    const set = await gatherModelSet('tower.w3d', own, { listNames: async () => new Set(['tower.w3d']), readFile: async () => undefined });

    assert.strictEqual(set.hasOwnSkeleton, true);
    assert.strictEqual(set.skeleton, undefined);
    assert.deepStrictEqual(set.missingTextures, ['gone.tga']);
  });

  test("a shader material's normal map is gathered with the textures, though the asset catalogue leaves it out", async () => {
    const text = (value: string) => concatBytes(encodeUints(value.length + 1), encodeName(value, value.length + 1));
    const property = (name: string, value: string) =>
      buildChunk(0x053, concatBytes(encodeUints(1, name.length + 1), encodeName(name, name.length + 1), text(value)));
    const header = new Uint8Array(37);

    header.set(encodeName('NormalMapped.fx', 32), 1);
    const mesh = buildChunk(
      0x000,
      concatBytes(
        buildChunk(0x01f, meshHeader('WALL', 'FORT')),
        buildChunk(0x002, encodeFloats(0, 0, 0, 1, 0, 0, 0, 1, 0)),
        buildChunk(0x020, triangle(0, 1, 2)),
        buildChunk(0x050, buildChunk(0x051, concatBytes(buildChunk(0x052, header), property('DiffuseTexture', 'Fort.tga'), property('NormalMap', 'Fort_NRM.tga')), true), true),
      ),
      true,
    );
    const set = await gatherModelSet('fort.w3d', mesh, { listNames: async () => new Set(['fort.w3d', 'fort.dds', 'fort_nrm.tga']), readFile: async () => undefined });

    assert.deepStrictEqual(set.textures, [
      { name: 'fort.tga', file: 'fort.dds' },
      { name: 'fort_nrm.tga', file: 'fort_nrm.tga' },
    ]);
  });

  test('a texture is changed when its bytes differ or it was saved as PNG beside it, and unchanged otherwise', () => {
    const originals = [
      { name: 'skin.dds', bytes: new Uint8Array([1, 2]) },
      { name: 'cape.tga', bytes: new Uint8Array([3]) },
      { name: 'still.tga', bytes: new Uint8Array([4]) },
    ];
    const changes = findChangedTextures(originals, [
      { name: 'skin.dds', bytes: new Uint8Array([1, 2]) },
      { name: 'Skin.png', bytes: new Uint8Array([9]) },
      { name: 'cape.tga', bytes: new Uint8Array([5]) },
      { name: 'still.tga', bytes: new Uint8Array([4]) },
    ]);

    assert.deepStrictEqual(changes, [
      { file: 'skin.dds', source: 'Skin.png' },
      { file: 'cape.tga', source: 'cape.tga' },
    ]);
  });

  test('the files land at their game paths below a mod folder', () => {
    const plan = planModelWrites({ kind: 'folder', folder: 'C:\\Mods\\MyMod\\' }, ['art/w3d/un/unit_skn.w3d']);

    assert.deepStrictEqual(plan, { writes: [{ gamePath: 'art/w3d/un/unit_skn.w3d', path: 'C:\\Mods\\MyMod/art/w3d/un/unit_skn.w3d' }] });
  });

  test('a new file goes into the folder of its first two letters, leading dots skipped', () => {
    assert.strictEqual(getModelGamePath('unit_new.w3d'), 'art/w3d/un/unit_new.w3d');
    assert.strictEqual(getModelGamePath('..clip.w3d'), 'art/w3d/cl/..clip.w3d');
  });

  test('a mod archive takes the game path as its entry path', () => {
    const plan = planModelWrites({ kind: 'archive', archive: 'C:\\Mods\\mymod.big', isReadOnly: false }, ['art/w3d/un/unit_skn.w3d']);

    assert.deepStrictEqual(plan, { writes: [{ gamePath: 'art/w3d/un/unit_skn.w3d', path: 'art/w3d/un/unit_skn.w3d' }] });
  });

  test('a read-only archive or a path leaving the mod refuses every write, naming the target', () => {
    const install = 'C:\\Games\\ROTWK';
    const readOnly = planModelWrites({ kind: 'archive', archive: `${install}\\W3D.big`, isReadOnly: true }, ['art/w3d/a.w3d']);
    const leaving = planModelWrites({ kind: 'folder', folder: 'C:\\Mods\\MyMod' }, ['../../evil.w3d']);

    assert.ok('refusal' in readOnly && readOnly.refusal.includes(`${install}\\W3D.big`), JSON.stringify(readOnly));
    assert.ok('refusal' in leaving && leaving.refusal.includes('MyMod'), JSON.stringify(leaving));
  });

  test('a mod archive or folder inside a game install takes the write, as the archive policy allows', () => {
    const install = 'C:\\Games\\ROTWK';

    assert.ok('writes' in planModelWrites({ kind: 'archive', archive: `${install}\\!!quickgame.big`, isReadOnly: false }, ['art/w3d/a.w3d']));
    assert.ok('writes' in planModelWrites({ kind: 'folder', folder: `${install}\\Data` }, ['art/w3d/a.w3d']));
  });

  test('INI words that could name a bone or sub-object are listed once, comments left out', () => {
    assert.deepStrictEqual(
      listContextNames(['Object UnitA\n  ShowSubObject = FLAG UNIT.BANNER ; HIDDEN_BONE\n  Turret = TURRET01\n  ShowSubObject = flag\nEnd']),
      ['Object', 'UnitA', 'ShowSubObject', 'FLAG', 'UNIT.BANNER', 'Turret', 'TURRET01', 'End'],
    );
  });
});
