import * as assert from 'assert';
import { readW3dChunkTree } from '../../formats/w3d/w3dChunkTree';
import type { W3dChunkNode } from '../../formats/w3d/w3dChunkTree';
import { compareW3dModels } from '../../game/modelExchange/compareW3dModels';
import { describeW3dComparison } from '../../game/modelExchange/describeW3dComparison';
import { buildChunk, concatBytes, encodeFloats, encodeName, encodeUints, meshHeader, pivot, triangle } from './w3dSynth';

const readTree = (...parts: Uint8Array[]): W3dChunkNode[] => {
  const result = readW3dChunkTree(concatBytes(...parts));

  if ('error' in result) {
    throw new Error(result.error);
  }
  return result.chunks;
};

const AABTREE = buildChunk(
  0x090,
  concatBytes(buildChunk(0x091, encodeUints(1, 1)), buildChunk(0x092, encodeUints(0)), buildChunk(0x093, new Uint8Array(32))),
  true,
);

const buildMesh = (name: string, { attributes = 0, texture = 'Unit.tga', extra = [] as Uint8Array[] } = {}) =>
  buildChunk(
    0x000,
    concatBytes(
      buildChunk(0x01f, meshHeader(name, 'UNIT', attributes)),
      buildChunk(0x002, encodeFloats(0, 0, 0, 1, 0, 0, 0, 1, 0)),
      buildChunk(0x020, triangle(0, 1, 2)),
      buildChunk(0x030, buildChunk(0x031, buildChunk(0x032, encodeName(texture, texture.length + 1)), true), true),
      ...extra,
    ),
    true,
  );

const buildHierarchy = (...names: string[]) =>
  buildChunk(
    0x100,
    concatBytes(
      buildChunk(0x101, concatBytes(encodeUints(0), encodeName('UNIT_SKL', 16), encodeUints(names.length), encodeFloats(0, 0, 0))),
      buildChunk(0x102, concatBytes(...names.map((name, index) => pivot(name, index - 1 >>> 0, [0, 0, index])))),
    ),
    true,
  );

const buildHlod = (...subObjects: [number, string][]) =>
  buildChunk(
    0x700,
    concatBytes(
      buildChunk(0x701, concatBytes(encodeUints(0, 1), encodeName('UNIT', 16), encodeName('UNIT_SKL', 16))),
      buildChunk(
        0x702,
        concatBytes(
          buildChunk(0x703, concatBytes(encodeUints(subObjects.length), encodeFloats(0))),
          ...subObjects.map(([bone, name]) => buildChunk(0x704, concatBytes(encodeUints(bone), encodeName(name, 32)))),
        ),
        true,
      ),
    ),
    true,
  );

const buildAnimation = (name: string, flavor?: number) => {
  const header = concatBytes(encodeUints(0), encodeName(name, 16), encodeName('UNIT_SKL', 16), encodeUints(10));

  if (flavor === undefined) {
    return buildChunk(0x200, concatBytes(buildChunk(0x201, concatBytes(header, encodeUints(30))), buildChunk(0x203, encodeUints(0, 1))), true);
  }
  const rateAndFlavor = new Uint8Array(4);

  new DataView(rateAndFlavor.buffer).setUint16(0, 30, true);
  new DataView(rateAndFlavor.buffer).setUint16(2, flavor, true);

  return buildChunk(0x280, buildChunk(0x281, concatBytes(header, rateAndFlavor)), true);
};

suite('W3D model comparison', () => {
  test('a model compared with itself reports nothing', () => {
    const model = () => readTree(buildHierarchy('ROOTTRANSFORM', 'ARM'), buildMesh('BODY', { extra: [AABTREE] }), buildHlod([1, 'UNIT.BODY']));
    const comparison = compareW3dModels(model(), model());

    assert.strictEqual(comparison.isIdentical, true);
    assert.strictEqual(describeW3dComparison(comparison), 'The models are identical.');
  });

  test('a lost AABTree is reported by chunk kind and mesh', () => {
    const comparison = compareW3dModels(readTree(buildMesh('BODY', { extra: [AABTREE] })), readTree(buildMesh('BODY')));

    assert.deepStrictEqual(
      comparison.lostChunks.map(({ chunk, before, after, owners }) => [chunk, before, after, owners]),
      [
        ['AABTREE', 1, 0, ['UNIT.BODY']],
        ['AABTREE_HEADER', 1, 0, ['UNIT.BODY']],
        ['AABTREE_POLYINDICES', 1, 0, ['UNIT.BODY']],
        ['AABTREE_NODES', 1, 0, ['UNIT.BODY']],
      ],
    );
    assert.deepStrictEqual(comparison.objects, [{ kind: 'mesh', name: 'UNIT.BODY', change: 'changed', chunks: ['AABTREE'] }]);
  });

  test('an unknown chunk lost is marked unknown', () => {
    const comparison = compareW3dModels(readTree(buildMesh('BODY', { extra: [buildChunk(0x777, encodeUints(1))] })), readTree(buildMesh('BODY')));

    assert.deepStrictEqual(
      comparison.lostChunks.map(({ chunk, isKnown }) => [chunk, isKnown]),
      [['0x777', false]],
    );
  });

  test('a HIDDEN flag cleared is reported by mesh', () => {
    const comparison = compareW3dModels(readTree(buildMesh('SHIELD', { attributes: 0x1000 })), readTree(buildMesh('SHIELD')));

    assert.deepStrictEqual(comparison.meshFlags, [{ mesh: 'UNIT.SHIELD', flag: 'HIDDEN', before: true, after: false }]);
    assert.match(describeW3dComparison(comparison), /UNIT\.SHIELD: HIDDEN cleared/);
  });

  test('a two-sided skin turned camera-oriented reports the flag and the geometry type as one value', () => {
    const comparison = compareW3dModels(
      readTree(buildMesh('FX', { attributes: 0x22000 })),
      readTree(buildMesh('FX', { attributes: 0x60000 })),
    );

    assert.deepStrictEqual(comparison.meshFlags.map(({ flag, after }) => [flag, after]), [['TWO_SIDED', false]]);
    assert.deepStrictEqual(comparison.geometryTypes, [{ mesh: 'UNIT.FX', before: 'skin', after: 'camera-oriented' }]);
    assert.match(describeW3dComparison(comparison), /UNIT\.FX: skin -> camera-oriented/);
  });

  test('a changed material pass is reported by its number alone', () => {
    const pass = (stage: number) => buildChunk(0x038, buildChunk(0x039, encodeUints(stage)), true);
    const comparison = compareW3dModels(
      readTree(buildMesh('BODY', { extra: [pass(0)] })),
      readTree(buildMesh('BODY', { extra: [pass(1)] })),
    );

    assert.deepStrictEqual(comparison.materials.map(({ detail }) => detail), ['material pass 0 changed']);
  });

  test('a renamed pivot is reported as renamed, and a sub-object on it has not moved', () => {
    const before = readTree(buildHierarchy('ROOTTRANSFORM', 'ARM'), buildHlod([1, 'UNIT.BODY']));
    const after = readTree(buildHierarchy('ROOTTRANSFORM', 'ARM_L'), buildHlod([1, 'UNIT.BODY']));
    const comparison = compareW3dModels(before, after);

    assert.deepStrictEqual(comparison.pivots, [{ name: 'ARM', change: 'renamed', renamedTo: 'ARM_L', details: [] }]);
    assert.deepStrictEqual(comparison.subObjects, []);
    assert.doesNotMatch(describeW3dComparison(comparison), /moved/);
  });

  test('a renamed parent pivot leaves its children unchanged', () => {
    const comparison = compareW3dModels(
      readTree(buildHierarchy('ROOTTRANSFORM', 'ARM', 'HAND')),
      readTree(buildHierarchy('ROOTTRANSFORM', 'ARM_L', 'HAND')),
    );

    assert.deepStrictEqual(comparison.pivots, [{ name: 'ARM', change: 'renamed', renamedTo: 'ARM_L', details: [] }]);
  });

  test('a chain of renames, every bone suffixed, is reported as renames', () => {
    const comparison = compareW3dModels(
      readTree(buildHierarchy('ROOT', 'ARM', 'HAND')),
      readTree(buildHierarchy('ROOT.001', 'ARM.001', 'HAND.001')),
    );

    assert.deepStrictEqual(
      comparison.pivots.map(({ name, change, renamedTo }) => [name, change, renamedTo]),
      [
        ['ROOT', 'renamed', 'ROOT.001'],
        ['ARM', 'renamed', 'ARM.001'],
        ['HAND', 'renamed', 'HAND.001'],
      ],
    );
  });

  test('a sub-object moved to another bone is reported with both bones', () => {
    const comparison = compareW3dModels(
      readTree(buildHierarchy('ROOTTRANSFORM', 'ARM', 'HEAD'), buildHlod([1, 'UNIT.BODY'])),
      readTree(buildHierarchy('ROOTTRANSFORM', 'ARM', 'HEAD'), buildHlod([2, 'UNIT.BODY'])),
    );

    assert.deepStrictEqual(comparison.subObjects, [
      { name: 'UNIT.BODY', array: 'lod 0', change: 'changed', boneBefore: 'ARM', boneAfter: 'HEAD' },
    ]);
    assert.match(describeW3dComparison(comparison), /UNIT\.BODY \(lod 0\) moved from bone ARM to HEAD/);
  });

  test('a pivot removed and another added elsewhere are reported apart', () => {
    const comparison = compareW3dModels(
      readTree(buildHierarchy('ROOTTRANSFORM', 'ARM', 'HEAD')),
      readTree(buildHierarchy('ROOTTRANSFORM', 'HEAD', 'TAIL')),
    );

    assert.deepStrictEqual(
      comparison.pivots.map(({ name, change, details }) => [name, change, details]),
      [
        ['ARM', 'removed', []],
        ['HEAD', 'changed', ['parent ARM -> ROOTTRANSFORM', 'placement changed']],
        ['TAIL', 'added', []],
      ],
    );
  });

  test('an animation stored with another codec reports both codecs, and a bit channel dropped is lost', () => {
    const comparison = compareW3dModels(readTree(buildAnimation('IDLE', 1)), readTree(buildAnimation('IDLE')));
    const reverse = compareW3dModels(readTree(buildAnimation('IDLE')), readTree(buildAnimation('IDLE', 0)));

    assert.deepStrictEqual(comparison.codecs, [{ animation: 'IDLE', before: 'adaptive-delta', after: 'uncompressed' }]);
    assert.deepStrictEqual(comparison.objects.map(({ change, chunks }) => [change, chunks]), [
      ['changed', ['stored as COMPRESSED_ANIMATION, now ANIMATION']],
    ]);
    assert.deepStrictEqual(reverse.codecs, [{ animation: 'IDLE', before: 'uncompressed', after: 'time-coded' }]);
    assert.deepStrictEqual(reverse.lostChunks.map(({ chunk }) => chunk), ['ANIMATION', 'ANIMATION_HEADER', 'BIT_CHANNEL']);
  });

  test('a name cut to fill its 16-character field is reported, and one that already did is not', () => {
    const comparison = compareW3dModels(
      readTree(buildHierarchy('ROOTTRANSFORM', 'BONE_THAT_WAS_L', 'EXACTLY16CHARSAB')),
      readTree(buildHierarchy('ROOTTRANSFORM', 'BONE_THAT_WAS_LO', 'EXACTLY16CHARSAB')),
    );

    assert.deepStrictEqual(comparison.longNames, [{ owner: 'pivot', name: 'BONE_THAT_WAS_LO', fieldLength: 16 }]);
  });

  test('a texture swapped and a mesh added or removed are reported by name', () => {
    const comparison = compareW3dModels(
      readTree(buildMesh('BODY'), buildMesh('SPEAR')),
      readTree(buildMesh('BODY', { texture: 'Other.tga' }), buildMesh('SHIELD')),
    );

    assert.deepStrictEqual(comparison.materials.map(({ detail }) => detail), ['texture Unit.tga removed', 'texture Other.tga added']);
    assert.deepStrictEqual(
      comparison.objects.map(({ name, change }) => [name, change]),
      [
        ['UNIT.SPEAR', 'removed'],
        ['UNIT.BODY', 'changed'],
        ['UNIT.SHIELD', 'added'],
      ],
    );
  });

  test('a bone and a sub-object INI names that are now gone are reported', () => {
    const before = readTree(buildHierarchy('ROOTTRANSFORM', 'FIREFX01'), buildMesh('BANNER'), buildHlod([1, 'UNIT.BANNER']));
    const after = readTree(buildHierarchy('ROOTTRANSFORM', 'FIREFX1'), buildMesh('BANNER'), buildHlod([1, 'UNIT.FLAG']));
    const comparison = compareW3dModels(before, after, { names: ['firefx01', 'BANNER', 'NOT_THERE'] });

    assert.deepStrictEqual(comparison.missingReferences, [{ name: 'firefx01', was: 'bone' }]);
    assert.deepStrictEqual(
      compareW3dModels(before, readTree(buildHierarchy('ROOTTRANSFORM', 'FIREFX01')), { names: ['BANNER'] }).missingReferences,
      [{ name: 'BANNER', was: 'sub-object' }],
    );
  });
});
