import * as assert from 'assert';
import { createPriorityQueue } from '../../core/createPriorityQueue';
import { BLEND_TILE_VERSIONS } from '../../formats/map/mapBlendTiles';
import { parseMap, writeMap } from '../../formats/map/mapFile';
import { TERRAIN_PLANES } from '../../formats/map/mapTerrain';
import { compressEar } from '../../formats/refpack/refpack';
import { getCellBlend, getCornerRamp } from '../../game/terrain/cellBlend';
import { getCellCliff, getMapCliffClass } from '../../game/terrain/cellCliff';
import {
  buildTerrainChunk,
  getGroundHeight,
  isFoldAlongAd,
  listChunkExtents,
  planTerrain,
  VERTEX_FLOATS,
  VISIBLE_PLANE,
} from '../../game/terrain/terrainChunk';
import type { TerrainSource } from '../../game/terrain/terrainChunk';
import { getTerrainTexturePath, readTerrainTexture } from '../../game/terrain/terrainTexture';
import { createTileLayout } from '../../game/terrain/tileLayout';
import { triangulatePolygon } from '../../game/terrain/triangulatePolygon';
import { getVerticalScale } from '../../game/terrain/verticalScale';
import { sendTerrainTextures } from '../../features/map/terrainTextures';
import type { TerrainTextureMessage } from '../../webview/map/protocol';
import {
  buildBlendTilePayload,
  buildStandingWaterPayload,
  buildTerrainMap,
} from './mapSynth';
import type { SynthBlendTiles } from './mapSynth';

const CLASSES = [
  { firstTile: 0, tileCount: 4, width: 2, name: 'GrassA' },
  { firstTile: 4, tileCount: 4, width: 2, name: 'RockB' },
];

const BLEND_TILES: SynthBlendTiles = {
  width: 3,
  height: 2,
  tiles: [0, 4, 8, 13, 2, 1],
  blends: [0, 1, 0, 0, 0, 0],
  extraBlends: [0, 2, 0, 0, 0, 0],
  cliffs: [0, 0, 0, 1, 0, 0],
  classes: CLASSES,
  blendRecords: [
    { tile: 16, horizontal: true },
    { tile: 20, rightDiagonal: true, longDiagonal: 1 },
  ],
  cliffRecords: [{ tile: 16, uvs: [0, 1, 0.5, 1, 0.5, -2.5, 0, -2.5] }],
};

const blendTileMap = (version: number, params: SynthBlendTiles = BLEND_TILES) =>
  buildTerrainMap(params.width, params.height, [], [
    { name: 'BlendTileData', version, payload: buildBlendTilePayload(version, params) },
  ]);

const ramp = (flags: Record<string, boolean | number>) =>
  getCornerRamp({
    tile: 0,
    horizontal: false,
    vertical: false,
    rightDiagonal: false,
    leftDiagonal: false,
    inverted: false,
    longDiagonal: 0,
    customEdgeClass: 0,
    ...flags,
  });

suite('Map terrain', () => {
  suite('BlendTileData', () => {
    for (const version of BLEND_TILE_VERSIONS) {
      test(`version ${version} reads every array and record, and the map writes back byte for byte`, () => {
        const wide = version >= 14;
        const params = { ...BLEND_TILES, blends: [0, 1, 0, wide ? 70000 : 0, 0, 0] };
        const bytes = blendTileMap(version, params);
        const map = parseMap(bytes);
        const tiles = map.blendTiles!;

        assert.deepStrictEqual(map.problems, []);
        assert.strictEqual(tiles.version, version);
        assert.deepStrictEqual([...tiles.tiles], [0, 4, 8, 13, 2, 1]);
        assert.deepStrictEqual([...tiles.blends], [0, 1, 0, wide ? 70000 : 0, 0, 0]);
        assert.deepStrictEqual([...tiles.extraBlends], [0, 2, 0, 0, 0, 0]);
        assert.deepStrictEqual([...tiles.cliffs], [0, 0, 0, 1, 0, 0]);
        assert.deepStrictEqual(
          tiles.textureClasses.map((entry) => entry.name),
          ['GrassA', 'RockB'],
        );
        assert.strictEqual(tiles.blendRecords.length, 2);
        assert.strictEqual(tiles.blendRecords[1].rightDiagonal, true);
        assert.strictEqual(tiles.blendRecords[1].longDiagonal, 1);
        assert.deepStrictEqual(tiles.cliffRecords[0].uvs, [0, 1, 0.5, 1, 0.5, -2.5, 0, -2.5]);
        assert.deepStrictEqual(writeMap(map), bytes);

        const compressed = compressEar(bytes);

        assert.deepStrictEqual(parseMap(writeMap(parseMap(compressed))).body, bytes);
      });
    }

    test('a declared count of 0 or 1 both mean no records', () => {
      for (const declared of [0, 1]) {
        const map = parseMap(
          blendTileMap(8, { width: 2, height: 2, declaredBlends: declared, declaredCliffs: declared }),
        );

        assert.deepStrictEqual(map.problems, []);
        assert.deepStrictEqual(map.blendTiles?.blendRecords, []);
        assert.deepStrictEqual(map.blendTiles?.cliffRecords, []);
      }
    });

    test('an unknown version is a problem, kept as read, and the rest of the map still reads', () => {
      const bytes = buildTerrainMap(2, 2, [1, 2, 3, 4], [
        { name: 'BlendTileData', version: 13, payload: buildBlendTilePayload(8, { width: 2, height: 2 }) },
      ]);
      const map = parseMap(bytes);

      assert.strictEqual(map.blendTiles, undefined);
      assert.match(map.problems.join(), /BlendTileData: version 13/);
      assert.deepStrictEqual([...(map.heights?.samples ?? [])], [1, 2, 3, 4]);
      assert.deepStrictEqual(writeMap(map), bytes);
    });
  });

  suite('StandingWaterAreas', () => {
    test('reads each polygon and its height in world units', () => {
      const payload = buildStandingWaterPayload([
        { name: 'Lake', height: 120, points: [[0, 0], [40, 0], [40, 30]] },
        { name: 'Moat', height: 7, points: [[1, 2], [3, 4], [5, 6], [7, 8]] },
      ]);
      const bytes = buildTerrainMap(2, 2, [], [{ name: 'StandingWaterAreas', version: 2, payload }]);
      const map = parseMap(bytes);

      assert.deepStrictEqual(map.problems, []);
      assert.deepStrictEqual(
        map.standingWater?.map(({ name, height, points }) => [name, height, points.length]),
        [
          ['Lake', 120, 3],
          ['Moat', 7, 4],
        ],
      );
      assert.deepStrictEqual(map.standingWater?.[0].points[2], [40, 30]);
      assert.deepStrictEqual(writeMap(map), bytes);
    });

    test('another version is refused by name', () => {
      const payload = buildStandingWaterPayload([]);
      const map = parseMap(buildTerrainMap(2, 2, [], [{ name: 'StandingWaterAreas', version: 3, payload }]));

      assert.strictEqual(map.standingWater, undefined);
      assert.match(map.problems.join(), /StandingWaterAreas: version 3/);
    });
  });

  test('the terrain lights are the sun and the two terrain accents, lights 0, 4 and 5', () => {
    const values: number[] = [];

    for (let config = 0; config < 4; config++) {
      for (let light = 0; light < 9; light++) {
        values.push(...Array.from({ length: 9 }, () => config * 10 + light));
      }
    }

    const payload = new Uint8Array(4 + values.length * 4 + 4);

    new DataView(payload.buffer).setUint32(0, 3, true);
    values.forEach((value, at) => new DataView(payload.buffer).setFloat32(4 + at * 4, value, true));

    const map = parseMap(buildTerrainMap(2, 2, [], [{ name: 'GlobalLighting', version: 8, payload }]));

    assert.deepStrictEqual(
      map.lighting?.terrainLights.map((lights) => lights.map((light) => light.color[0])),
      [
        [0, 4, 5],
        [10, 14, 15],
        [20, 24, 25],
        [30, 34, 35],
      ],
    );
    assert.deepStrictEqual(map.lighting?.terrainSuns.map((sun) => sun.direction[2]), [0, 10, 20, 30]);
    assert.deepStrictEqual(
      map.lighting?.objectLights.map((lights) => lights.map((light) => light.ambient[1])),
      [
        [1, 2, 3],
        [11, 12, 13],
        [21, 22, 23],
        [31, 32, 33],
      ],
    );
  });

  suite('tiles, blends and cliffs', () => {
    const layout = createTileLayout(CLASSES);

    test('a tile value picks its class, tile and quadrant, with v counted from the image bottom', () => {
      assert.deepStrictEqual(layout.getCell(0), { textureClass: 0, uvXY: [0, 1], uvX1Y1: [0.25, 0.75] });
      assert.deepStrictEqual(layout.getCell(1 << 2)?.uvXY, [0.5, 1]);
      assert.deepStrictEqual(layout.getCell(2 << 2)?.uvXY, [0, 0.5]);
      assert.deepStrictEqual(layout.getCell(1)?.uvXY, [0.25, 1]);
      assert.deepStrictEqual(layout.getCell(2)?.uvXY, [0, 0.75]);
      assert.deepStrictEqual(layout.getCell(3)?.uvX1Y1, [0.5, 0.5]);
      assert.strictEqual(layout.getCell(5 << 2)?.textureClass, 1);
      assert.strictEqual(layout.getCell(8 << 2), undefined);
    });

    test('each blend flag gives its corner ramp, unclamped', () => {
      assert.deepStrictEqual(ramp({ horizontal: true }), [0, 1, 0, 1]);
      assert.deepStrictEqual(ramp({ horizontal: true, inverted: true }), [1, 0, 1, 0]);
      assert.deepStrictEqual(ramp({ vertical: true }), [0, 0, 1, 1]);
      assert.deepStrictEqual(ramp({ vertical: true, inverted: true }), [1, 1, 0, 0]);
      assert.deepStrictEqual(ramp({ rightDiagonal: true }), [-1, 0, 0, 1]);
      assert.deepStrictEqual(ramp({ rightDiagonal: true, inverted: true }), [0, 1, -1, 0]);
      assert.deepStrictEqual(ramp({ leftDiagonal: true }), [0, -1, 1, 0]);
      assert.deepStrictEqual(ramp({ leftDiagonal: true, inverted: true }), [1, 0, 0, -1]);
      assert.deepStrictEqual(ramp({ rightDiagonal: true, longDiagonal: 1 }), [0, 1, 1, 2]);
      assert.deepStrictEqual(ramp({ horizontal: true, longDiagonal: 1 }), [0, 1, 0, 1]);
      assert.deepStrictEqual(ramp({}), [0, 0, 0, 0]);
    });

    test('a blend index is one-based and a record covering no corner draws nothing', () => {
      const records = [
        { tile: 16, horizontal: true, vertical: false, rightDiagonal: false, leftDiagonal: false, inverted: false, longDiagonal: 0, customEdgeClass: 0 },
        { tile: 16, horizontal: false, vertical: false, rightDiagonal: false, leftDiagonal: false, inverted: false, longDiagonal: 0, customEdgeClass: 0 },
      ];

      assert.strictEqual(getCellBlend(layout, records, 0), undefined);
      assert.strictEqual(getCellBlend(layout, records, 1)?.tile.textureClass, 1);
      assert.strictEqual(getCellBlend(layout, records, 2), undefined);
      assert.strictEqual(getCellBlend(layout, records, 3), undefined);
    });

    test('a cliff record applies only to a layer of its own class, its pairs counter-clockwise', () => {
      const records = [{ tile: 16, uvs: [0, 1, 0.5, 1, 0.5, -2.5, 0, -2.5], flip: 0, unknown: 0 }];

      assert.deepStrictEqual(getCellCliff(layout, records, 1, 1)?.uvs, [
        [0, 1],
        [0.5, 1],
        [0, -2.5],
        [0.5, -2.5],
      ]);
      assert.strictEqual(getCellCliff(layout, records, 1, 0), undefined);
      assert.strictEqual(getCellCliff(layout, records, 1, undefined), undefined);
      assert.strictEqual(getCellCliff(layout, records, 0, 1), undefined);
      assert.strictEqual(getCellCliff(layout, records, 2, 1), undefined);
      assert.strictEqual(getMapCliffClass(layout, records), 1);
      assert.strictEqual(getMapCliffClass(layout, []), undefined);
    });
  });

  suite('chunks', () => {
    test('a map is cut into chunks of at most 64 quads a side, none for a single sample', () => {
      const extents = listChunkExtents(130, 66);

      assert.strictEqual(extents.length, 6);
      assert.deepStrictEqual(extents[2], { x0: 128, y0: 0, x1: 129, y1: 64 });
      assert.deepStrictEqual(extents[5], { x0: 128, y0: 64, x1: 129, y1: 65 });
      assert.deepStrictEqual(listChunkExtents(1, 1), []);
    });

    const source: TerrainSource = {
      width: 3,
      height: 3,
      border: 1,
      samples: [0, 9, 0, 0, 1, 50, 0, 0, 0],
      verticalScale: 2,
      textures: {
        tiles: [4 << 2, 0, 0, 0, 0, 0, 0, 0, 0],
        blends: [0, 0, 0, 1, 0, 0, 0, 0, 0],
        extraBlends: [0, 0, 0, 2, 0, 0, 0, 0, 0],
        cliffs: [0, 1, 0, 0, 0, 0, 0, 0, 0],
        textureClasses: CLASSES,
        blendRecords: [
          { tile: 16, horizontal: true, vertical: false, rightDiagonal: false, leftDiagonal: false, inverted: false, longDiagonal: 0, customEdgeClass: 0 },
          { tile: 20, horizontal: false, vertical: true, rightDiagonal: false, leftDiagonal: false, inverted: false, longDiagonal: 0, customEdgeClass: 0 },
        ],
        cliffRecords: [{ tile: 0, uvs: [0, 1, 0.5, 1, 0.5, -2.5, 0, -2.5], flip: 0, unknown: 0 }],
      },
    };

    test('the fold takes the diagonal whose ends are closer in height', () => {
      assert.strictEqual(isFoldAlongAd(source, 0, 0), true);
      assert.strictEqual(isFoldAlongAd(source, 1, 0), false);
    });

    test('the fold takes A-D on a tie, on gentle ground and on a cliff record its tile refuses, as the game does', () => {
      const cell = (samples: number[], textures?: TerrainSource['textures']): TerrainSource => ({
        width: 2,
        height: 2,
        border: 0,
        samples,
        verticalScale: 2,
        textures,
      });
      const layout = createTileLayout(CLASSES);

      assert.strictEqual(isFoldAlongAd(cell([0, 10, 10, 0]), 0, 0), true);
      assert.strictEqual(isFoldAlongAd(cell([0, 1, 1, 2]), 0, 0), true);
      assert.strictEqual(isFoldAlongAd(cell([0, 1, 1, 3]), 0, 0), false);
      const refused = cell([0, 20, 20, 40], {
        tiles: [4 << 2, 0, 0, 0],
        blends: [0, 0, 0, 0],
        extraBlends: [0, 0, 0, 0],
        cliffs: [1, 0, 0, 0],
        textureClasses: CLASSES,
        blendRecords: [],
        cliffRecords: [{ tile: 0, uvs: [0, 0, 1, 0, 1, 1, 0, 1], flip: 0, unknown: 0 }],
      });

      assert.strictEqual(isFoldAlongAd(refused, 0, 0, layout), true);
      assert.strictEqual(isFoldAlongAd(refused, 0, 0), false);
      assert.strictEqual(isFoldAlongAd({ ...refused, textures: { ...refused.textures!, tiles: [0, 0, 0, 0] } }, 0, 0, layout), false);
      assert.strictEqual(isFoldAlongAd(cell([0, 20, 20, 40]), 1, 0), true);
    });

    test('parts come base first by class, then blend, then extra blend, four vertices a quad', () => {
      const parts = buildTerrainChunk(planTerrain(source), { x0: 0, y0: 0, x1: 2, y1: 2 });

      assert.deepStrictEqual(
        parts.map((part) => [part.layer, part.textureClass, part.vertices.length / VERTEX_FLOATS]),
        [
          [0, 0, 12],
          [0, 1, 4],
          [1, 1, 4],
          [2, 1, 4],
        ],
      );

      const [, rock] = parts;

      assert.deepStrictEqual([...rock.indices], [0, 1, 3, 0, 3, 2]);
      assert.deepStrictEqual([...rock.vertices.subarray(0, 3)], [-10, -10, 0]);
      assert.deepStrictEqual([...rock.vertices.subarray(6, 9)], [0, 1, 1]);

      const blend = parts[2];

      assert.deepStrictEqual(
        [0, 1, 2, 3].map((vertex) => blend.vertices[vertex * VERTEX_FLOATS + 8]),
        [0, 1, 0, 1],
      );
    });

    test('a cell drawing its cliff record uses the map cliff class and draws no overlay', () => {
      const withBlend = {
        ...source,
        textures: { ...source.textures!, blends: [0, 1, 0, 0, 0, 0, 0, 0, 0], extraBlends: Array(9).fill(0) },
      };
      const parts = buildTerrainChunk(planTerrain(withBlend), { x0: 0, y0: 0, x1: 2, y1: 2 });
      const grass = parts.find((part) => part.layer === 0 && part.textureClass === 0)!;

      assert.deepStrictEqual(parts.filter((part) => part.layer !== 0), []);
      const uvAt = (vertex: number) => [
        ...grass.vertices.subarray(vertex * VERTEX_FLOATS + 6, vertex * VERTEX_FLOATS + 8),
      ];

      assert.deepStrictEqual([0, 1, 2, 3].map(uvAt), [
        [0, 1],
        [0.5, 1],
        [0, -2.5],
        [0.5, -2.5],
      ]);
    });

    test('a map without a texture layout draws one untextured base part', () => {
      const parts = buildTerrainChunk(planTerrain({ ...source, textures: undefined }), {
        x0: 0,
        y0: 0,
        x1: 2,
        y1: 2,
      });

      assert.deepStrictEqual(
        parts.map((part) => [part.layer, part.textureClass, part.indices.length]),
        [[0, undefined, 24]],
      );
    });

    test('a cell whose visible bit is clear draws nothing in any layer, as the game leaves a hole there', () => {
      const extent = { x0: 0, y0: 0, x1: 2, y1: 2 };
      const listCells = (planes?: number[]) =>
        buildTerrainChunk(planTerrain({ ...source, planes }), extent).map((part) => [part.layer, part.textureClass, ...part.cells]);
      const shown = 1 << VISIBLE_PLANE;

      assert.strictEqual(VISIBLE_PLANE, TERRAIN_PLANES.visible);
      const planes = [shown, shown | 1, shown, 1, shown, shown, shown, shown, shown];

      assert.deepStrictEqual(listCells(planes), [[0, 0, 1, 65], [0, 1, 0]]);
      assert.deepStrictEqual(listCells(), [[0, 0, 1, 64, 65], [0, 1, 0], [1, 1, 64], [2, 1, 64]]);
    });

    test('the ground height is bilinear in world units', () => {
      assert.strictEqual(getGroundHeight(source, -5, -10), 9);
      assert.strictEqual(getGroundHeight(source, 0, 0), 2);
      assert.strictEqual(getVerticalScale(2), 0.0390625);
      assert.strictEqual(getVerticalScale(1), 0.625);
    });
  });

  suite('water polygons', () => {
    const area = (points: [number, number][], triangles: [number, number, number][]) =>
      triangles.reduce((sum, [a, b, c]) => {
        const [ax, ay] = points[a];
        const [bx, by] = points[b];
        const [cx, cy] = points[c];

        return sum + ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / 2;
      }, 0);

    test('a concave polygon is ear clipped into counter-clockwise triangles covering it exactly', () => {
      const shape: [number, number][] = [[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]];

      for (const points of [shape, [...shape].reverse()]) {
        const triangles = triangulatePolygon(points);

        assert.strictEqual(triangles.length, 4);
        assert.strictEqual(area(points, triangles), 3);
        for (const triangle of triangles) {
          assert.ok(area(points, [triangle]) > 0);
        }
      }
    });

    test('too few points, no area or a coordinate that is not finite give nothing', () => {
      assert.deepStrictEqual(triangulatePolygon([[0, 0], [1, 1]]), []);
      assert.deepStrictEqual(triangulatePolygon([[0, 0], [1, 1], [2, 2]]), []);
      assert.deepStrictEqual(triangulatePolygon([[0, 0], [1, Number.NaN], [2, 0]]), []);
    });
  });

  suite('terrain textures', () => {
    test('a Terrain block names its texture by the first word of its last Texture line', () => {
      assert.strictEqual(
        readTerrainTexture([
          '  Texture = Old.tga',
          '  Texture = TGrass01.tga NEXT Region Misc ; a comment',
          '  Class = Type Grass',
        ]),
        'TGrass01.tga',
      );
      assert.strictEqual(readTerrainTexture(['; Texture = Commented.tga', '  Class = Grass']), undefined);
      assert.strictEqual(getTerrainTexturePath('TGrass01.tga'), 'art/terrain/TGrass01.tga');
      assert.strictEqual(getTerrainTexturePath('art\\terrain\\x.tga'), 'art/terrain/x.tga');
    });

    test('each class gets one message, bytes as a plain Uint8Array or the reason none came', async () => {
      const reads: string[] = [];
      const sent: TerrainTextureMessage[] = [];

      await sendTerrainTextures(
        [
          { firstTile: 0, tileCount: 4, width: 2, name: 'Grass' },
          { firstTile: 4, tileCount: 4, width: 2, name: 'Unknown' },
          { firstTile: 8, tileCount: 4, width: 2, name: 'GRASS' },
          { firstTile: 12, tileCount: 4, width: 2, name: 'Rock' },
        ],
        {
          readTerrainBlock: async (name) =>
            ({ grass: ['Texture = TGrass.tga'], rock: ['Texture = TRock.tga'] })[name.toLowerCase()],
          readFile: async (path) => {
            reads.push(path);
            return path.endsWith('TGrass.tga') ? Buffer.from([1, 2, 3]) : undefined;
          },
        },
        (message) => sent.push(message),
      );

      assert.deepStrictEqual(reads, ['art/terrain/TGrass.tga', 'art/terrain/TGrass_nrm.tga', 'art/terrain/TRock.tga', 'art/terrain/TRock_nrm.tga']);
      assert.deepStrictEqual(
        sent.map(({ textureClass, path, missing }) => [textureClass, path, missing]),
        [
          [0, 'art/terrain/TGrass.tga', undefined],
          [1, undefined, 'terrain type Unknown is not in terrain.ini'],
          [2, 'art/terrain/TGrass.tga', undefined],
          [3, 'art/terrain/TRock.tga', 'art/terrain/TRock.tga is not in the load order'],
        ],
      );
      assert.strictEqual(sent[0].bytes?.constructor, Uint8Array);
      assert.deepStrictEqual([...sent[0].bytes!], [1, 2, 3]);
      assert.strictEqual(sent[0].normalBytes, undefined);
    });

    test('through a load queue, the classes of the prioritised terrain types are read and sent before the rest', async () => {
      const queue = createPriorityQueue({ concurrency: 1, burst: 3 });
      const sent: TerrainTextureMessage[] = [];

      queue.prioritise(['rock']);
      await sendTerrainTextures(
        ['Grass', 'Sand', 'Mud', 'Rock'].map((name, at) => ({ firstTile: at * 4, tileCount: 4, width: 2, name })),
        { readTerrainBlock: async (name) => [`Texture = T${name}.tga`], readFile: async () => Buffer.from([1]) },
        (message) => sent.push(message),
        { queue },
      );

      assert.deepStrictEqual(
        sent.map((message) => message.name),
        ['Grass', 'Rock', 'Sand', 'Mud'],
      );
    });

    test('a class texture with an _nrm sibling sends its normal map too', async () => {
      const sent: TerrainTextureMessage[] = [];

      await sendTerrainTextures(
        [{ firstTile: 0, tileCount: 4, width: 2, name: 'Rock' }],
        {
          readTerrainBlock: async () => ['Texture = TRock.tga'],
          readFile: async (path) => (/TRock(_nrm)?\.tga$/.test(path) ? Buffer.from(path.endsWith('_nrm.tga') ? [9] : [1]) : undefined),
        },
        (message) => sent.push(message),
      );

      assert.strictEqual(sent[0].normalPath, 'art/terrain/TRock_nrm.tga');
      assert.strictEqual(sent[0].normalBytes?.constructor, Uint8Array);
      assert.deepStrictEqual([...sent[0].normalBytes!], [9]);
    });

    test('a texture file just written sends again only the classes drawing it, each replacing what it had, the others not read', async () => {
      const reads: string[] = [];
      const sent: TerrainTextureMessage[] = [];

      await sendTerrainTextures(
        [
          { firstTile: 0, tileCount: 4, width: 2, name: 'Grass' },
          { firstTile: 4, tileCount: 4, width: 2, name: 'Rock' },
          { firstTile: 8, tileCount: 4, width: 2, name: 'GrassCopy' },
        ],
        {
          readTerrainBlock: async (name) => [name === 'Rock' ? 'Texture = TRock.tga' : 'Texture = TGrass.tga'],
          readFile: async (path) => {
            reads.push(path);
            return Buffer.from([7]);
          },
        },
        (message) => sent.push(message),
        { written: 'tgrass' },
      );

      assert.deepStrictEqual(reads, ['art/terrain/TGrass.tga', 'art/terrain/TGrass_nrm.tga', 'art/terrain/TGrass.tga', 'art/terrain/TGrass_nrm.tga']);
      assert.deepStrictEqual(
        sent.map(({ textureClass, name, isReplacing }) => [textureClass, name, isReplacing]),
        [
          [0, 'Grass', true],
          [2, 'GrassCopy', true],
        ],
      );
    });
  });
});
