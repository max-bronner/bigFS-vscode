import * as assert from 'assert';
import { readRoadStyle, readRoadStyles } from '../../features/map/roadStyles';
import {
  CROSSROADS_CELL_V,
  END_CAP_CELL_U,
  JUNCTION_CELL_U,
  ROAD_LIFT,
  ROAD_VERTEX_FLOATS,
  STRAIGHT_BAND_V,
  TEE_CELL_V,
  buildRoads,
  getHalfWidth,
  getMitrePoints,
  pairRoadSegments,
  type RoadPoint,
} from '../../game/terrain/roadMesh';
import { loadSageIniSchema } from './loadSageIniSchema';
import { createShowcaseRoadSources } from './objectShowcase';

const FLAT = { width: 12, height: 12, border: 0, samples: new Array<number>(144).fill(100), verticalScale: 0.04 };
const STYLE = { width: 20, widthInTexture: 0.9 };
const REPEAT = 80;

const toPoints = (segments: [number, number, number, number, number?, number?][], template = 'Lane'): RoadPoint[] =>
  segments.flatMap(([x0, y0, x1, y1, startFlags = 0, endFlags = 0]) => [
    { x: x0, y: y0, flags: 0x2 | startFlags, template },
    { x: x1, y: y1, flags: 0x4 | endFlags, template },
  ]);

const build = (points: RoadPoint[]) => buildRoads(FLAT, points, (name) => (name === 'lane' ? STYLE : undefined));

const vertex = (vertices: Float32Array, at: number) => {
  const base = at * ROAD_VERTEX_FLOATS;

  return { position: [...vertices.slice(base, base + 3)], uv: [...vertices.slice(base + 6, base + 8)] };
};

const close = (actual: number[], expected: number[], message = '') =>
  expected.forEach((value, at) => assert.ok(Math.abs(actual[at] - value) < 1e-4, `${message}[${at}] ${actual[at]} != ${value}`));

suite('Map roads in 3D', () => {
  test('a start pairs with the very next object only when it is an end; the half width is width times width in texture over two', () => {
    assert.deepStrictEqual(pairRoadSegments([{ flags: 2 }, { flags: 4 }, { flags: 2 }, { flags: 0 }, { flags: 4 }, { flags: 2 | 8 }, { flags: 4 | 8 }]), [
      [0, 1],
      [5, 6],
    ]);
    assert.strictEqual(getHalfWidth(STYLE), 9);
    assert.strictEqual(getHalfWidth({ width: 0, widthInTexture: 0.9 }), undefined);
  });

  test('a straight segment is a ribbon of one station a cell, at the highest corner plus the lift, the atlas projected onto its axes', () => {
    const { meshes, stats } = build(toPoints([[10, 20, 50, 20]]));
    const [mesh] = meshes;

    assert.strictEqual(mesh.vertices.length / ROAD_VERTEX_FLOATS, 10);
    assert.strictEqual(mesh.indices.length, 4 * 6);
    assert.strictEqual(stats.triangles, 8);
    close(vertex(mesh.vertices, 0).position, [10, 29, 4 + ROAD_LIFT], 'start left ');
    close(vertex(mesh.vertices, 0).uv, [0, STRAIGHT_BAND_V - 9 / REPEAT], 'start left uv ');
    close(vertex(mesh.vertices, 1).position, [10, 11, 4 + ROAD_LIFT], 'start right ');
    close(vertex(mesh.vertices, 1).uv, [0, STRAIGHT_BAND_V + 9 / REPEAT], 'start right uv ');
    close(vertex(mesh.vertices, 8).uv, [40 / REPEAT, STRAIGHT_BAND_V - 9 / REPEAT], 'end left uv ');
    assert.deepStrictEqual([...mesh.indices.slice(0, 6)], [0, 1, 2, 1, 3, 2]);
  });

  test('a bend mitres both segments to where their edges meet, and a hairpin past the limit stays square', () => {
    const { meshes, stats } = build(toPoints([[10, 20, 50, 20], [50, 20, 50, 60]]));
    const vertices = meshes[0].vertices;

    close(vertex(vertices, 8).position, [41, 29], 'first segment end left ');
    close(vertex(vertices, 9).position, [59, 11], 'first segment end right ');
    close(vertex(vertices, 10).position, [41, 29], 'second segment start left ');
    assert.strictEqual(stats.mitred, 1);
    assert.strictEqual(getMitrePoints([-1, 0], [-1, 0.0001], [0, 0], 9), undefined);
  });

  test('segments filed nose to nose are turned to run one way before they are joined', () => {
    const { stats } = build(toPoints([[10, 20, 50, 20], [90, 20, 50, 20]]));

    assert.strictEqual(stats.reoriented, 1);
    assert.strictEqual(stats.mitred, 1);
  });

  test('three arms meeting take the tee: arms cut back half a width, the piece from the tee cell pointing at the stem', () => {
    const { meshes, stats } = build(toPoints([[10, 50, 50, 50], [90, 50, 50, 50], [50, 10, 50, 50]]));
    const vertices = meshes[0].vertices;
    const count = vertices.length / ROAD_VERTEX_FLOATS;

    assert.strictEqual(stats.tees, 1);
    close(vertex(vertices, 6).position, [40, 59], 'west arm end left ');
    close(vertex(vertices, count - 4).position, [60.3, 59], 'tee piece first corner ');
    close(vertex(vertices, count - 4).uv, [JUNCTION_CELL_U - 9 / REPEAT, TEE_CELL_V - 10.3 / REPEAT], 'tee piece uv ');
  });

  test('four arms take the crossroads piece, and a free end flagged for it takes the end cap', () => {
    const { meshes, stats } = build(
      toPoints([
        [10, 50, 50, 50, 0x80],
        [90, 50, 50, 50],
        [50, 10, 50, 50],
        [50, 90, 50, 50],
      ]),
    );
    const vertices = meshes[0].vertices;
    const uvs = Array.from({ length: vertices.length / ROAD_VERTEX_FLOATS }, (_, at) => vertex(vertices, at).uv);

    assert.strictEqual(stats.crossroads, 1);
    assert.strictEqual(stats.endCaps, 1);
    assert.ok(uvs.some(([u, v]) => Math.abs(u - JUNCTION_CELL_U) < 0.15 && Math.abs(v - CROSSROADS_CELL_V) < 0.15));
    assert.ok(uvs.some(([u]) => Math.abs(u - END_CAP_CELL_U) < 0.2));
  });

  test('a road type no Road block declares is skipped and named', () => {
    const { meshes, stats } = build(toPoints([[10, 20, 50, 20]], 'Dirt'));

    assert.deepStrictEqual(meshes, []);
    assert.deepStrictEqual(stats.undeclared, ['dirt']);
  });

  test('a Road declaration gives its width, width in texture and texture; one no INI declares is left out', async () => {
    const schema = loadSageIniSchema();

    assert.deepStrictEqual(
      readRoadStyle('Gravel', ['Road Gravel', '  Texture = TRGravel.tga', '  RoadWidth = 35', '  RoadWidthInTexture = 0.95', 'End'], schema),
      { name: 'Gravel', width: 35, widthInTexture: 0.95, texture: 'TRGravel.tga' },
    );
    assert.deepStrictEqual(
      (await readRoadStyles(['ShowRoad', 'Nowhere'], createShowcaseRoadSources(schema))).roads.map((road) => road.name),
      ['ShowRoad'],
    );
  });
});
