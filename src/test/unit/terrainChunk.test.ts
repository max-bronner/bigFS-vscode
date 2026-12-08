import * as assert from 'assert';
import type { MapBlendRecord } from '../../formats/map/mapBlendTiles';
import {
  ALL_LAYERS,
  VERTEX_FLOATS,
  buildTerrainChunk,
  listChunkExtents,
  planTerrain,
  rewritePartRows,
} from '../../game/terrain/terrainChunk';
import type { TerrainPart, TerrainSource } from '../../game/terrain/terrainChunk';

const createRandom = (seed: number) => () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};

const record = (tile: number, shape: Partial<MapBlendRecord>): MapBlendRecord => ({
  tile,
  horizontal: false,
  vertical: false,
  rightDiagonal: false,
  leftDiagonal: false,
  inverted: false,
  longDiagonal: 0,
  customEdgeClass: 0,
  ...shape,
});

const createSource = (): TerrainSource => {
  const width = 80;
  const height = 70;
  const random = createRandom(7);
  const cells = width * height;
  const pick = (chance: number, value: () => number) => Array.from({ length: cells }, () => (random() < chance ? value() : 0));

  return {
    width,
    height,
    border: 3,
    samples: Array.from({ length: cells }, () => Math.floor(random() * 255)),
    verticalScale: 0.625,
    textures: {
      tiles: Array.from({ length: cells }, () => Math.floor(random() * 8) << 2),
      blends: pick(0.4, () => 1 + Math.floor(random() * 3)),
      extraBlends: pick(0.2, () => 1 + Math.floor(random() * 3)),
      cliffs: pick(0.3, () => 1 + Math.floor(random() * 2)),
      textureClasses: [
        { firstTile: 0, tileCount: 4, width: 2, name: 'GrassA' },
        { firstTile: 4, tileCount: 4, width: 2, name: 'RockB' },
      ],
      blendRecords: [record(16, { horizontal: true }), record(4, { vertical: true, inverted: true }), record(20, { rightDiagonal: true, longDiagonal: 1 })],
      cliffRecords: [
        { tile: 16, uvs: [0, 1, 0.5, 1, 0.5, -2.5, 0, -2.5], flip: 0, unknown: 0 },
        { tile: 0, uvs: [0, 0, 1, 0, 1, 1, 0, 1], flip: 0, unknown: 0 },
      ],
    },
  };
};

const copyParts = (parts: TerrainPart[]): TerrainPart[] =>
  parts.map((part) => ({ ...part, vertices: part.vertices.slice(), indices: part.indices.slice() }));

suite('terrain chunks', () => {
  test('rewriting the rows a height change reached lays what a rebuild lays', () => {
    const source = createSource();
    const plan = planTerrain(source);
    const samples = source.samples as number[];
    const extents = listChunkExtents(source.width, source.height);
    const before = extents.map((extent) => buildTerrainChunk(plan, extent));

    for (let y = 20; y <= 30; y++) {
      for (let x = 58; x <= 70; x++) {
        samples[y * source.width + x] += 90;
      }
    }

    let rewritten = 0;

    extents.forEach((extent, at) => {
      const parts = copyParts(before[at]);

      for (const part of parts) {
        const rewrite = rewritePartRows(plan, extent, part, 20 - 2, 30 + 1);

        if (rewrite) {
          part.vertices.set(rewrite.vertices, rewrite.firstQuad * 4 * VERTEX_FLOATS);
          part.indices.set(rewrite.indices, rewrite.firstQuad * 6);
          rewritten++;
        }
      }
      assert.deepStrictEqual(parts, buildTerrainChunk(plan, extent));
    });
    assert.ok(rewritten > 0);
  });

  test('a rewrite is nothing for rows a part has no quad on', () => {
    const source = createSource();
    const plan = planTerrain(source);
    const [extent] = listChunkExtents(source.width, source.height);
    const [base] = buildTerrainChunk(plan, extent);

    assert.strictEqual(rewritePartRows(plan, extent, base, 200, 210), undefined);
  });

  test('a build of some layers holds the same parts as the whole build has in them', () => {
    const source = createSource();
    const plan = planTerrain(source);

    for (const extent of listChunkExtents(source.width, source.height)) {
      const whole = buildTerrainChunk(plan, extent, ALL_LAYERS);

      for (const layers of [0b001, 0b010, 0b100, 0b110]) {
        assert.deepStrictEqual(
          buildTerrainChunk(plan, extent, layers),
          whole.filter((part) => layers & (1 << part.layer)),
        );
      }
    }
  });

  test('each quad names its chunk cell, rising in the order laid', () => {
    const source = createSource();
    const plan = planTerrain(source);
    const extent = listChunkExtents(source.width, source.height)[1];

    for (const part of buildTerrainChunk(plan, extent)) {
      assert.strictEqual(part.cells.length * 6, part.indices.length);
      assert.ok(part.cells.every((cell, at) => at === 0 || cell > part.cells[at - 1]));

      const cell = part.cells[0];
      const x = extent.x0 + (cell % 64);
      const y = extent.y0 + Math.floor(cell / 64);

      assert.deepStrictEqual([...part.vertices.subarray(0, 2)], [(x - source.border) * 10, (y - source.border) * 10]);
    }
  });
});
