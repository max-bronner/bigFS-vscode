import { createW3dStructWriter } from './createW3dStructWriter';
import { W3D_CHUNK } from './w3dChunkIds';
import type { W3dChunkNode } from './w3dChunkTree';

const MAX_LEAF_TRIANGLES = 4;
const LEAF = 0x80000000;

interface TreeNode {
  min: number[];
  max: number[];
  front: number;
  back: number;
}

export const buildW3dAabTree = (positions: ArrayLike<number>, indices: ArrayLike<number>): W3dChunkNode => {
  const triangleCount = Math.floor(indices.length / 3);
  const centres = new Float64Array(triangleCount * 3);
  const mins = new Float64Array(triangleCount * 3);
  const maxes = new Float64Array(triangleCount * 3);

  for (let triangle = 0; triangle < triangleCount; triangle++) {
    for (let axis = 0; axis < 3; axis++) {
      const values = [0, 1, 2].map((corner) => positions[indices[triangle * 3 + corner] * 3 + axis]);

      mins[triangle * 3 + axis] = Math.min(...values);
      maxes[triangle * 3 + axis] = Math.max(...values);
      centres[triangle * 3 + axis] = (values[0] + values[1] + values[2]) / 3;
    }
  }
  const nodes: TreeNode[] = [];
  const order: number[] = [];
  const build = (triangles: number[]): number => {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];

    for (const triangle of triangles) {
      for (let axis = 0; axis < 3; axis++) {
        min[axis] = Math.min(min[axis], mins[triangle * 3 + axis]);
        max[axis] = Math.max(max[axis], maxes[triangle * 3 + axis]);
      }
    }
    const index = nodes.length;
    const node: TreeNode = { min: triangles.length ? min : [0, 0, 0], max: triangles.length ? max : [0, 0, 0], front: 0, back: 0 };

    nodes.push(node);
    if (triangles.length <= MAX_LEAF_TRIANGLES) {
      node.front = (LEAF | order.length) >>> 0;
      node.back = triangles.length;
      order.push(...triangles);
      return index;
    }
    const sides = [0, 1, 2].map((axis) => max[axis] - min[axis]);
    const axis = sides.indexOf(Math.max(...sides));
    const sorted = [...triangles].sort((a, b) => centres[a * 3 + axis] - centres[b * 3 + axis] || a - b);
    const half = sorted.length >> 1;

    node.front = build(sorted.slice(0, half));
    node.back = build(sorted.slice(half));
    return index;
  };

  build(Array.from({ length: triangleCount }, (_value, triangle) => triangle));
  const header = createW3dStructWriter().u32(nodes.length).u32(triangleCount).raw(new Uint8Array(24)).bytes();
  const polygons = createW3dStructWriter();
  const written = createW3dStructWriter();

  order.forEach((triangle) => polygons.u32(triangle));
  for (const node of nodes) {
    [...node.min, ...node.max].forEach((value) => written.f32(value));
    written.u32(node.front).u32(node.back);
  }
  return {
    id: W3D_CHUNK.AABTREE,
    isContainer: true,
    children: [
      { id: W3D_CHUNK.AABTREE_HEADER, isContainer: false, payload: header },
      { id: W3D_CHUNK.AABTREE_POLYINDICES, isContainer: false, payload: polygons.bytes() },
      { id: W3D_CHUNK.AABTREE_NODES, isContainer: false, payload: written.bytes() },
    ],
  };
};
