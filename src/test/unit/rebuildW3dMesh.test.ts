import * as assert from 'assert';
import { buildW3dAabTree } from '../../formats/w3d/buildW3dAabTree';
import { rebuildW3dMesh } from '../../formats/w3d/rebuildW3dMesh';
import type { W3dMeshGeometry } from '../../formats/w3d/rebuildW3dMesh';
import { W3D_CHUNK } from '../../formats/w3d/w3dChunkIds';
import { readW3dChunkTree } from '../../formats/w3d/w3dChunkTree';
import type { W3dChunkNode } from '../../formats/w3d/w3dChunkTree';
import { buildChunk, concatBytes, encodeFloats, meshHeader, triangle } from './w3dSynth';

const buildMesh = (ids: number[]): W3dChunkNode => {
  const payloads = new Map<number, Uint8Array>([
    [W3D_CHUNK.MESH_HEADER3, meshHeader('SKIN', 'UNIT', 0x00020000)],
    [W3D_CHUNK.VERTICES, encodeFloats(0, 0, 0, 1, 0, 0, 0, 1, 0)],
    [W3D_CHUNK.VERTEX_NORMALS, encodeFloats(0, 0, 1, 0, 0, 1, 0, 0, 1)],
    [W3D_CHUNK.VERTICES_2, encodeFloats(0, 0, 0, 1, 0, 0, 0, 1, 0)],
    [W3D_CHUNK.VERTEX_NORMALS_2, encodeFloats(0, 0, 1, 0, 0, 1, 0, 0, 1)],
    [W3D_CHUNK.TRIANGLES, triangle(0, 1, 2)],
  ]);
  const tree = readW3dChunkTree(buildChunk(W3D_CHUNK.MESH, concatBytes(...ids.map((id) => buildChunk(id, payloads.get(id)!))), true));

  assert.ok(!('error' in tree));
  return tree.chunks[0];
};

const GEOMETRY: W3dMeshGeometry = {
  positions: Float32Array.of(0, 0, 0, 2, 0, 0, 0, 2, 0),
  normals: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1),
  secondPositions: Float32Array.of(1, 1, 1, 2, 2, 2, 3, 3, 3),
  secondNormals: Float32Array.of(0, 1, 0, 0, 1, 0, 0, 1, 0),
  indices: Uint32Array.of(0, 1, 2),
  surfaceTypes: Uint32Array.of(13),
  shadeIndices: Uint32Array.of(0, 1, 2),
  passes: [],
};

const listIds = (mesh: W3dChunkNode) => (mesh.isContainer ? mesh.children.map((child) => child.id) : []);

suite('W3D mesh rebuild', () => {
  test('a mesh with second-bone normals but no second-bone vertices gets each once', () => {
    const { mesh } = rebuildW3dMesh(
      buildMesh([W3D_CHUNK.MESH_HEADER3, W3D_CHUNK.VERTICES, W3D_CHUNK.VERTEX_NORMALS, W3D_CHUNK.VERTEX_NORMALS_2, W3D_CHUNK.TRIANGLES]),
      GEOMETRY,
    );

    assert.deepStrictEqual(listIds(mesh), [
      W3D_CHUNK.MESH_HEADER3,
      W3D_CHUNK.VERTICES,
      W3D_CHUNK.VERTEX_NORMALS,
      W3D_CHUNK.VERTICES_2,
      W3D_CHUNK.VERTEX_NORMALS_2,
      W3D_CHUNK.TRIANGLES,
    ]);
  });

  test('a mesh without normals gets its second-bone arrays after its vertices', () => {
    const { mesh } = rebuildW3dMesh(buildMesh([W3D_CHUNK.MESH_HEADER3, W3D_CHUNK.VERTICES, W3D_CHUNK.TRIANGLES]), GEOMETRY);

    assert.deepStrictEqual(listIds(mesh), [W3D_CHUNK.MESH_HEADER3, W3D_CHUNK.VERTICES, W3D_CHUNK.VERTICES_2, W3D_CHUNK.VERTEX_NORMALS_2, W3D_CHUNK.TRIANGLES]);
    const second = mesh.isContainer ? mesh.children.find((child) => child.id === W3D_CHUNK.VERTICES_2) : undefined;

    assert.ok(second && !second.isContainer);
    assert.deepStrictEqual(Array.from(new Float32Array(Uint8Array.from(second.payload).buffer)), Array.from(GEOMETRY.secondPositions!));
  });

  test('a box tree holds every triangle once, in leaves of at most four, each box inside its parent and numbered after it', () => {
    const positions: number[] = [];
    const indices: number[] = [];

    for (let at = 0; at < 50; at++) {
      positions.push(at, 0, 0, at + 1, 0, 0, at, 1, at % 3);
      indices.push(at * 3, at * 3 + 1, at * 3 + 2);
    }
    const tree = buildW3dAabTree(Float32Array.from(positions), Uint32Array.from(indices));
    const [header, polygons, nodes] = tree.isContainer ? tree.children.map((child) => (child.isContainer ? new DataView(new ArrayBuffer(0)) : new DataView(Uint8Array.from(child.payload).buffer))) : [];

    assert.deepStrictEqual(tree.isContainer && tree.children.map((child) => child.id), [W3D_CHUNK.AABTREE_HEADER, W3D_CHUNK.AABTREE_POLYINDICES, W3D_CHUNK.AABTREE_NODES]);
    assert.strictEqual(header.byteLength, 32);
    const nodeCount = header.getUint32(0, true);

    assert.strictEqual(header.getUint32(4, true), 50);
    assert.strictEqual(nodes.byteLength, nodeCount * 32);
    const seen = new Array<number>(50).fill(0);
    const box = (node: number) => [0, 1, 2, 3, 4, 5].map((at) => nodes.getFloat32(node * 32 + at * 4, true));
    const visit = (node: number, parent: number) => {
      assert.ok(node > parent);
      const front = nodes.getUint32(node * 32 + 24, true);
      const back = nodes.getUint32(node * 32 + 28, true);
      const [x0, y0, z0, x1, y1, z1] = box(node);

      if (front & 0x80000000) {
        assert.ok(back >= 1 && back <= 4);
        for (let at = front & 0x7fffffff; at < (front & 0x7fffffff) + back; at++) {
          const triangle = polygons.getUint32(at * 4, true);

          seen[triangle]++;
          for (let corner = 0; corner < 3; corner++) {
            const vertex = indices[triangle * 3 + corner];
            const [x, y, z] = positions.slice(vertex * 3, vertex * 3 + 3);

            assert.ok(x >= x0 && y >= y0 && z >= z0 && x <= x1 && y <= y1 && z <= z1);
          }
        }
        return;
      }
      for (const child of [front, back]) {
        const [a0, b0, c0, a1, b1, c1] = box(child);

        assert.ok(a0 >= x0 && b0 >= y0 && c0 >= z0 && a1 <= x1 && b1 <= y1 && c1 <= z1);
        visit(child, node);
      }
    };

    visit(0, -1);
    assert.deepStrictEqual(seen, new Array<number>(50).fill(1));
  });

  test('a mesh holding a box tree gets one over its new triangles', () => {
    const original = buildMesh([W3D_CHUNK.MESH_HEADER3, W3D_CHUNK.VERTICES, W3D_CHUNK.TRIANGLES]);

    assert.ok(original.isContainer);
    original.children.push({ id: W3D_CHUNK.AABTREE, isContainer: true, children: [] });
    const { mesh, dropped } = rebuildW3dMesh(original, GEOMETRY);
    const tree = mesh.isContainer ? mesh.children.find((child) => child.id === W3D_CHUNK.AABTREE) : undefined;

    assert.deepStrictEqual(dropped, []);
    assert.deepStrictEqual(tree, buildW3dAabTree(GEOMETRY.positions, GEOMETRY.indices));
  });

  test('a mesh holding both keeps them in place, rewritten', () => {
    const ids = [W3D_CHUNK.MESH_HEADER3, W3D_CHUNK.VERTICES, W3D_CHUNK.VERTEX_NORMALS, W3D_CHUNK.VERTICES_2, W3D_CHUNK.VERTEX_NORMALS_2, W3D_CHUNK.TRIANGLES];

    assert.deepStrictEqual(listIds(rebuildW3dMesh(buildMesh(ids), GEOMETRY).mesh), ids);
  });
});
