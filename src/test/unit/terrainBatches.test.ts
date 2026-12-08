import * as assert from 'assert';
import { layOutBatch, listBatchRanges } from '../../game/terrain/terrainBatches';

const quadPart = (chunk: number, quads: number) => ({
  chunk,
  vertexCount: quads * 4,
  indices: Uint16Array.from({ length: quads * 6 }, (_, at) => Math.floor(at / 6) * 4 + [0, 1, 2, 0, 2, 3][at % 6]),
});

suite('Terrain batches', () => {
  test('parts are laid end to end, each one\'s indices raised by the vertices before it', () => {
    const layout = layOutBatch([quadPart(0, 1), quadPart(2, 2)]);

    assert.deepStrictEqual(layout.slices, [
      { chunk: 0, vertexBase: 0, firstIndex: 0, count: 6 },
      { chunk: 2, vertexBase: 4, firstIndex: 6, count: 12 },
    ]);
    assert.strictEqual(layout.vertexCount, 12);
    assert.deepStrictEqual([...layout.indices], [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11]);
  });

  test('the slices of chunks in view join into one range while they follow each other', () => {
    const { slices } = layOutBatch([quadPart(0, 1), quadPart(1, 1), quadPart(3, 2), quadPart(4, 1)]);

    assert.deepStrictEqual(listBatchRanges(slices, () => true), [[0, 30]]);
    assert.deepStrictEqual(listBatchRanges(slices, () => false), []);
  });

  test('a culled chunk between two drawn ones is drawn with them, and culled ones at either end are left out', () => {
    const { slices } = layOutBatch([quadPart(0, 1), quadPart(1, 1), quadPart(3, 2), quadPart(4, 1)]);

    assert.deepStrictEqual(listBatchRanges(slices, (chunk) => chunk !== 1), [[0, 30]]);
    assert.deepStrictEqual(listBatchRanges(slices, (chunk) => chunk === 1 || chunk === 3), [[6, 18]]);
  });

  test('a slice taken out of the batch splits the range around the gap it leaves', () => {
    const { slices } = layOutBatch([quadPart(0, 1), quadPart(1, 1), quadPart(2, 1)]);

    slices.splice(1, 1);
    assert.deepStrictEqual(listBatchRanges(slices, () => true), [[0, 6], [12, 6]]);
  });
});
