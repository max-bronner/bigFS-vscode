import * as assert from 'assert';
import {
  findW3dChunks,
  MAX_W3D_CHUNK_DEPTH,
  readW3dChunkTree,
  writeW3dChunkTree,
} from '../../formats/w3d/w3dChunkTree';
import type { W3dChunkNode } from '../../formats/w3d/w3dChunkTree';
import { findW3dObject, readW3dObjectName, readW3dPivots, readW3dSubObjects } from '../../formats/w3d/w3dChunkNames';
import { buildChunk, concatBytes, encodeName, encodeUints, hierarchy, hlod, mesh } from './w3dSynth';

const readTree = (bytes: Uint8Array): W3dChunkNode[] => {
  const result = readW3dChunkTree(bytes);

  if ('error' in result) {
    throw new Error(result.error);
  }
  return result.chunks;
};

const readError = (bytes: Uint8Array): string => {
  const result = readW3dChunkTree(bytes);

  assert.ok('error' in result, 'the read should fail');

  return result.error;
};

suite('W3D chunk tree', () => {
  test('a model with containers and leaves at several depths writes back byte for byte', () => {
    const bytes = concatBytes(mesh('BODY'), hierarchy, hlod, buildChunk(0x0c, new Uint8Array()), buildChunk(0x600, new Uint8Array(), true));
    const chunks = readTree(bytes);

    assert.deepStrictEqual(Buffer.from(writeW3dChunkTree(chunks)), Buffer.from(bytes));
    assert.strictEqual(chunks[3].isContainer, false);
    assert.strictEqual(chunks[4].isContainer, true);
  });

  test('a container keeps its container bit and its children, four deep', () => {
    const chunks = readTree(mesh('BODY'));
    const ids = findW3dChunks(chunks, [0x000, 0x038, 0x048, 0x049]);

    assert.strictEqual(chunks[0].isContainer, true);
    assert.strictEqual(ids.length, 1);
    assert.deepStrictEqual(ids[0].isContainer ? [] : [...ids[0].payload], [0, 0, 0, 0]);
  });

  test('a leaf whose payload happens to look like chunks stays a leaf', () => {
    const inner = buildChunk(0x002, encodeUints(1, 2));
    const bytes = buildChunk(0x00c, inner);
    const [leaf] = readTree(bytes);

    assert.strictEqual(leaf.isContainer, false);
    assert.deepStrictEqual(Buffer.from(writeW3dChunkTree([leaf])), Buffer.from(bytes));
  });

  test('a size past the end of the data fails with a message', () => {
    const bytes = buildChunk(0x000, buildChunk(0x002, encodeUints(1, 2, 3)), true);

    new DataView(bytes.buffer).setUint32(12, 16, true);

    assert.match(readError(bytes), /0x2 at 8 holds 16 bytes, 4 past/);
  });

  test('a top-level size past the file fails with a message', () => {
    const bytes = buildChunk(0x100, encodeUints(1));

    new DataView(bytes.buffer).setUint32(4, 0x7fffffff, true);

    assert.match(readError(bytes), /past the data/);
  });

  test('bytes too few for a chunk header after the last chunk fail the read', () => {
    assert.match(readError(concatBytes(buildChunk(0x100, encodeUints(1)), new Uint8Array(3))), /3 bytes too few/);
  });

  test('a depth bomb of nested containers stops at the depth cap', () => {
    let bytes: Uint8Array = new Uint8Array();

    for (let depth = 0; depth < MAX_W3D_CHUNK_DEPTH; depth++) {
      bytes = buildChunk(0x000, bytes, true);
    }

    assert.match(readError(bytes), /nest deeper than 32 levels/);
  });

  test('the deepest nesting allowed, a leaf on the last level, still reads and writes back', () => {
    let bytes: Uint8Array = buildChunk(0x002, encodeUints(7));

    for (let depth = 1; depth < MAX_W3D_CHUNK_DEPTH; depth++) {
      bytes = buildChunk(0x000, bytes, true);
    }

    assert.deepStrictEqual(Buffer.from(writeW3dChunkTree(readTree(bytes))), Buffer.from(bytes));
  });

  test('a run of zero-size chunks reads as that many chunks and ends', () => {
    const bytes = concatBytes(...Array.from({ length: 1000 }, () => buildChunk(0x000, new Uint8Array(), true)));
    const chunks = readTree(bytes);

    assert.strictEqual(chunks.length, 1000);
    assert.deepStrictEqual(Buffer.from(writeW3dChunkTree(chunks)), Buffer.from(bytes));
  });

  test('a mesh goes by CONTAINER.MESH and is found by that name in any case', () => {
    const chunks = readTree(concatBytes(hierarchy, mesh('BODY'), hlod));

    assert.strictEqual(readW3dObjectName(chunks[1]), 'UNIT.BODY');
    assert.strictEqual(readW3dObjectName(chunks[0]), 'UNIT_SKL');
    assert.strictEqual(findW3dObject(chunks, 'unit.body'), chunks[1]);
  });

  test('pivots and HLOD sub-objects read their names and links', () => {
    const chunks = readTree(concatBytes(hierarchy, hlod));
    const pivots = readW3dPivots(chunks[0]);
    const [subObject] = readW3dSubObjects(chunks[1]);

    assert.deepStrictEqual(
      pivots.map(({ name, parent }) => [name, parent]),
      [
        ['ROOTTRANSFORM', 0xffffffff],
        ['ARM', 0],
      ],
    );
    assert.deepStrictEqual([subObject.name, subObject.array, subObject.boneIndex], ['UNIT.BODY', 'lod 0', 1]);
  });

  test('a name that fills its field is marked as possibly cut', () => {
    const chunks = readTree(
      buildChunk(0x100, buildChunk(0x102, concatBytes(encodeName('SIXTEEN_CHARS_AB', 16), new Uint8Array(44))), true),
    );

    assert.strictEqual(readW3dPivots(chunks[0])[0].isFull, true);
  });
});
