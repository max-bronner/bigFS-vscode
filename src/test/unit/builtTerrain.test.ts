import * as assert from 'assert';
import { createBuiltTerrain } from '../../game/terrain/builtTerrain';
import { ALL_LAYERS, listChunkExtents, planTerrain } from '../../game/terrain/terrainChunk';
import type { TerrainSource } from '../../game/terrain/terrainChunk';

const WIDTH = 150;
const HEIGHT = 90;

const createSource = (): TerrainSource & { samples: number[]; textures: NonNullable<TerrainSource['textures']> & { tiles: number[]; blends: number[]; extraBlends: number[]; cliffs: number[] } } => {
  const cells = WIDTH * HEIGHT;

  return {
    width: WIDTH,
    height: HEIGHT,
    border: 0,
    samples: Array.from({ length: cells }, (_, at) => 100 + (at % 7)),
    verticalScale: 0.625,
    textures: {
      tiles: Array<number>(cells).fill(0),
      blends: Array<number>(cells).fill(0),
      extraBlends: Array<number>(cells).fill(0),
      cliffs: Array<number>(cells).fill(0),
      textureClasses: [{ firstTile: 0, tileCount: 4, width: 2, name: 'GrassA' }],
      blendRecords: [],
      cliffRecords: [],
    },
  };
};

const scanRange = (samples: readonly number[]) => [Math.min(...samples), Math.max(...samples)];

suite('built terrain', () => {
  test('the height range follows edits that raise, lower and give back the extremes', () => {
    const source = createSource();
    const built = createBuiltTerrain(planTerrain(source), listChunkExtents(WIDTH, HEIGHT));
    const edit = (x: number, y: number, value: number) => {
      source.samples[y * WIDTH + x] = value;
      built.compare({ x, y, width: 1, height: 1 });
      assert.deepStrictEqual(built.getSampleRange(), scanRange(source.samples), `after ${value} at ${x}, ${y}`);
    };

    assert.deepStrictEqual(built.getSampleRange(), [100, 106]);
    edit(140, 80, 900);
    edit(64, 64, 2);
    edit(140, 80, 101);
    edit(64, 64, 103);
  });

  test('a height change and a texture change come apart, with the layers each field reaches', () => {
    const source = createSource();
    const built = createBuiltTerrain(planTerrain(source), listChunkExtents(WIDTH, HEIGHT));
    const rect = { x: 10, y: 10, width: 20, height: 20 };

    source.samples[12 * WIDTH + 15] += 5;
    source.samples[25 * WIDTH + 11] += 5;
    assert.deepStrictEqual(built.compare(rect), { heights: { x0: 11, y0: 12, x1: 15, y1: 25 }, layers: 0 });
    assert.deepStrictEqual(built.compare(rect), { layers: 0 });

    source.textures.blends[20 * WIDTH + 20] = 1;
    assert.deepStrictEqual(built.compare(rect), { textures: { x0: 20, y0: 20, x1: 20, y1: 20 }, layers: 0b010 });

    source.textures.tiles[21 * WIDTH + 20] = 4;
    assert.deepStrictEqual(built.compare(rect).layers, 0b001);

    source.textures.cliffs[22 * WIDTH + 20] = 1;
    assert.deepStrictEqual(built.compare(rect).layers, ALL_LAYERS);
    source.textures.tiles[22 * WIDTH + 20] = 8;
    assert.deepStrictEqual(built.compare(rect).layers, ALL_LAYERS);
  });

  test('blend records replaced in place make the whole rectangle textured anew; records only added do not', () => {
    const source = createSource();
    const records = source.textures.blendRecords as object[];
    const record = { tile: 0, horizontal: true, vertical: false, rightDiagonal: false, leftDiagonal: false, inverted: false, longDiagonal: 0, customEdgeClass: 0 };
    const built = createBuiltTerrain(planTerrain(source), listChunkExtents(WIDTH, HEIGHT));
    const rect = { x: 0, y: 0, width: 4, height: 4 };

    records.push({ ...record });
    assert.deepStrictEqual(built.compare(rect), { layers: 0 });
    records[0] = { ...record, vertical: true };
    assert.deepStrictEqual(built.compare(rect), { textures: { x0: 0, y0: 0, x1: 3, y1: 3 }, layers: ALL_LAYERS });
  });
});
