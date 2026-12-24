import * as assert from 'assert';
import { getHitMeshBounds, readHitMeshes } from '../../formats/apt/aptHitMesh';
import type { HitMesh } from '../../formats/apt/aptHitMesh';
import { parseAptMovie, parseConst } from '../../formats/apt/aptMovie';
import { AptImage } from '../../formats/apt/writer/aptImage';
import { applyAptEdit } from '../../formats/apt/writer/applyAptEdit';
import type { AptEdit } from '../../formats/apt/writer/aptEdit';
import { createBoxMesh, createPolygonMesh, listOutlineEdges, removeMeshVertex, splitMeshEdge, weldHitMesh } from '../../webview/apt/hitMeshEdits';
import { buildMovie } from './aptMovieFixtures';

const editButton = (...edits: AptEdit[]) => {
  const { apt, constFile } = buildMovie();
  const { movieOffset } = parseConst(constFile);
  const image = new AptImage(Buffer.from(apt));
  const apply = (edit: AptEdit) => applyAptEdit(image, movieOffset, edit);

  apply({ kind: 'addCharacter', type: 'button' });
  edits.forEach(apply);

  const { characters } = parseAptMovie(image.bytes, movieOffset);

  return { image, characters, meshes: readHitMeshes(image.bytes, characters) };
};

const BUTTON = 5;
const TRIANGLE: HitMesh = { vertices: [-3, 2, 40.5, 2, 10, 60], triangles: [0, 2, 1] };

const getArea = ({ vertices, triangles }: HitMesh): number => {
  let area = 0;

  for (let at = 0; at < triangles.length; at += 3) {
    const [ax, ay, bx, by, cx, cy] = triangles.slice(at, at + 3).flatMap((index) => vertices.slice(index * 2, index * 2 + 2));

    area += Math.abs((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)) / 2;
  }
  return area;
};

suite('APT hit mesh', () => {
  test("a new button's mesh reads as its box", () => {
    const { meshes } = editButton();

    assert.deepStrictEqual(meshes[BUTTON], { vertices: [0, 0, 100, 0, 100, 30, 0, 30], triangles: [0, 1, 2, 0, 2, 3] });
  });

  test('a mesh written reads back, with the bounds and the count that go with it', () => {
    const { characters, meshes } = editButton({ kind: 'buttonHitMesh', id: BUTTON, mesh: TRIANGLE });
    const button = characters[BUTTON];

    assert.deepStrictEqual(meshes[BUTTON], TRIANGLE);
    assert.ok(button.type === 'button');
    assert.deepStrictEqual(button.bounds, [-3, 2, 40.5, 60]);
    assert.strictEqual(button.hitTriangles, 1);
  });

  test('a duplicate keeps its mesh when the original is edited', () => {
    const { meshes } = editButton({ kind: 'duplicateCharacter', id: BUTTON }, { kind: 'buttonHitMesh', id: BUTTON, mesh: TRIANGLE });

    assert.deepStrictEqual(meshes[BUTTON + 1].vertices, [0, 0, 100, 0, 100, 30, 0, 30]);
  });

  test('a mesh naming a vertex it lacks is refused', () => {
    for (const mesh of [
      { vertices: [0, 0, 1, 1], triangles: [0, 1, 2] },
      { vertices: [0, 0, 1, 1, 2, NaN], triangles: [0, 1, 2] },
      { vertices: [0, 0, 1, 1, 2, 2], triangles: [0, 1] },
    ]) {
      assert.throws(() => editButton({ kind: 'buttonHitMesh', id: BUTTON, mesh }), /not well formed/);
    }
  });

  test('a mesh pointing outside the file is left out, and a triangle without its vertex dropped', () => {
    const { image, characters } = editButton();
    const { offset } = characters[BUTTON];

    image.setU32(offset + 28, 0xffffffff);
    assert.deepStrictEqual(readHitMeshes(image.bytes, characters), {});
    image.setU32(offset + 28, 2);
    image.setU32(offset + 32, 3);
    assert.deepStrictEqual(readHitMeshes(image.bytes, characters)[BUTTON].triangles, [0, 1, 2]);
  });
});

suite('APT hit mesh edits', () => {
  const box = createBoxMesh([0, 0, 10, 10]);

  test('welding joins vertices at one point and winds the triangles alike', () => {
    const loose = { vertices: [0, 0, 10, 0, 10, 10, 0, 0, 0, 10, 10, 10], triangles: [0, 1, 2, 3, 4, 5] };
    const welded = weldHitMesh(loose);

    assert.strictEqual(welded.vertices.length, 8);
    assert.strictEqual(listOutlineEdges(welded).length, 4);
  });

  test('a vertex added on an inner edge splits both triangles beside it', () => {
    const split = splitMeshEdge(box, [0, 2], [5, 5]);

    assert.strictEqual(split.triangles.length / 3, 4);
    assert.strictEqual(getArea(split), 100);
  });

  test('removing a vertex runs the outline straight past it, and an inner one leaves the area whole', () => {
    assert.strictEqual(getArea(removeMeshVertex(box, 0)!), 50);
    assert.strictEqual(getArea(removeMeshVertex(box, 1)!), 50);
    assert.strictEqual(getArea(removeMeshVertex(splitMeshEdge(box, [0, 2], [5, 5]), 4)!), 100);
  });

  test('the last triangle does not go', () => {
    assert.strictEqual(removeMeshVertex(TRIANGLE, 0), undefined);
  });

  test('a polygon with a notch covers the polygon only', () => {
    const notched = createPolygonMesh([[0, 0], [10, 0], [10, 10], [5, 5], [0, 10]])!;

    assert.strictEqual(getArea(notched), 75);
    assert.deepStrictEqual(getHitMeshBounds(notched), [0, 0, 10, 10]);
    assert.strictEqual(createPolygonMesh([[0, 0], [10, 0], [20, 0]]), undefined);
  });
});
