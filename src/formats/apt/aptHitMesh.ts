import { AptReader } from './aptMovie';
import type { Character } from './aptMovie';

export interface HitMesh {
  vertices: number[];
  triangles: number[];
}

export const MAX_HIT_VERTICES = 0x8000;

export const readHitMeshes = (apt: Uint8Array, characters: readonly Character[]): Record<number, HitMesh> => {
  const reader = new AptReader(apt);
  const meshes: Record<number, HitMesh> = {};

  for (const character of characters) {
    if (character.type !== 'button') {
      continue;
    }
    try {
      const triangleCount = reader.u32(character.offset + 28);
      const vertexCount = reader.u32(character.offset + 32);
      const verticesAt = reader.u32(character.offset + 36);
      const trianglesAt = reader.u32(character.offset + 40);

      if (verticesAt + vertexCount * 8 > apt.length || trianglesAt + triangleCount * 6 > apt.length) {
        continue;
      }
      reader.countRecords(vertexCount + triangleCount);

      const triangles: number[] = [];

      for (let at = 0; at < triangleCount; at++) {
        const corners = [0, 2, 4].map((offset) => reader.u16(trianglesAt + at * 6 + offset));

        if (corners.every((corner) => corner < vertexCount && corner < MAX_HIT_VERTICES)) {
          triangles.push(...corners);
        }
      }
      meshes[character.id] = {
        vertices: Array.from({ length: vertexCount * 2 }, (_, at) => reader.f32(verticesAt + at * 4)),
        triangles,
      };
    } catch {
    }
  }
  return meshes;
};

export const isHitMeshWellFormed = (mesh: HitMesh): boolean =>
  Array.isArray(mesh?.vertices) &&
  Array.isArray(mesh.triangles) &&
  mesh.vertices.length % 2 === 0 &&
  mesh.vertices.length / 2 <= MAX_HIT_VERTICES &&
  mesh.vertices.every(Number.isFinite) &&
  mesh.triangles.length % 3 === 0 &&
  mesh.triangles.every((index) => Number.isInteger(index) && index >= 0 && index < mesh.vertices.length / 2);

export const getHitMeshBounds = ({ vertices, triangles }: HitMesh): [number, number, number, number] | undefined => {
  if (!triangles.length) {
    return undefined;
  }

  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];

  for (const index of triangles) {
    left = Math.min(left, vertices[index * 2]);
    right = Math.max(right, vertices[index * 2]);
    top = Math.min(top, vertices[index * 2 + 1]);
    bottom = Math.max(bottom, vertices[index * 2 + 1]);
  }
  return [left, top, right, bottom];
};
