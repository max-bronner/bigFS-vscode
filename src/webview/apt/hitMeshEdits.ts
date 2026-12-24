import type { HitMesh } from '../../formats/apt/aptHitMesh';
import type { Rect } from '../../formats/apt/aptMovie';
import { triangulatePolygon } from '../../game/terrain/triangulatePolygon';

export type MeshPoint = [number, number];

const getPoint = ({ vertices }: HitMesh, index: number): MeshPoint => [vertices[index * 2], vertices[index * 2 + 1]];

const getDoubleArea = ([ax, ay]: MeshPoint, [bx, by]: MeshPoint, [cx, cy]: MeshPoint) => (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);

export const weldHitMesh = (mesh: HitMesh): HitMesh => {
  const vertices: number[] = [];
  const triangles: number[] = [];
  const known = new Map<string, number>();
  const add = ([x, y]: MeshPoint): number => {
    const key = `${x},${y}`;
    let index = known.get(key);

    if (index === undefined) {
      index = vertices.length / 2;
      known.set(key, index);
      vertices.push(x, y);
    }
    return index;
  };

  for (let at = 0; at < mesh.triangles.length; at += 3) {
    const [a, b, c] = mesh.triangles.slice(at, at + 3).map((index) => getPoint(mesh, index));
    const area = getDoubleArea(a, b, c);

    if (area) {
      triangles.push(...(area > 0 ? [a, b, c] : [a, c, b]).map(add));
    }
  }
  return { vertices, triangles };
};

export const createPolygonMesh = (points: readonly MeshPoint[]): HitMesh | undefined => {
  const triangles = triangulatePolygon(points);

  return triangles.length ? weldHitMesh({ vertices: points.flat(), triangles: triangles.flat() }) : undefined;
};

export const createBoxMesh = ([left, top, right, bottom]: Rect): HitMesh => ({
  vertices: [left, top, right, top, right, bottom, left, bottom],
  triangles: [0, 1, 2, 0, 2, 3],
});

export const listOutlineEdges = ({ triangles }: HitMesh): [number, number][] => {
  const edges = new Map<string, { edge: [number, number]; count: number }>();

  for (let at = 0; at < triangles.length; at++) {
    const from = triangles[at];
    const to = triangles[at % 3 === 2 ? at - 2 : at + 1];
    const key = from < to ? `${from},${to}` : `${to},${from}`;
    const known = edges.get(key);

    if (known) {
      known.count++;
    } else {
      edges.set(key, { edge: [from, to], count: 1 });
    }
  }
  return [...edges.values()].flatMap(({ edge, count }) => (count === 1 ? [edge] : []));
};

export const moveMeshVertex = (mesh: HitMesh, index: number, [x, y]: MeshPoint): HitMesh => {
  const vertices = [...mesh.vertices];

  vertices.splice(index * 2, 2, x, y);
  return { vertices, triangles: [...mesh.triangles] };
};

export const splitMeshEdge = (mesh: HitMesh, [from, to]: readonly [number, number], point: MeshPoint): HitMesh => {
  const added = mesh.vertices.length / 2;
  const triangles: number[] = [];

  for (let at = 0; at < mesh.triangles.length; at += 3) {
    const corners = mesh.triangles.slice(at, at + 3);

    if (corners.includes(from) && corners.includes(to)) {
      triangles.push(
        ...corners.map((corner) => (corner === from ? added : corner)),
        ...corners.map((corner) => (corner === to ? added : corner)),
      );
    } else {
      triangles.push(...corners);
    }
  }
  return { vertices: [...mesh.vertices, ...point], triangles };
};

export const removeMeshVertex = (mesh: HitMesh, index: number): HitMesh | undefined => {
  const kept: number[] = [];
  const next = new Map<number, number>();

  for (let at = 0; at < mesh.triangles.length; at += 3) {
    const corners = mesh.triangles.slice(at, at + 3);
    const slot = corners.indexOf(index);

    if (slot < 0) {
      kept.push(...corners);
    } else {
      next.set(corners[(slot + 1) % 3], corners[(slot + 2) % 3]);
    }
  }
  while (next.size) {
    const ends = new Set(next.values());
    const start = [...next.keys()].find((each) => !ends.has(each)) ?? [...next.keys()][0];
    const ring = [start];

    for (let at = next.get(start); at !== undefined; at = next.get(at)) {
      next.delete(ring[ring.length - 1]);
      if (at === start) {
        break;
      }
      ring.push(at);
    }
    next.delete(ring[ring.length - 1]);

    const points = ring.map((each) => getPoint(mesh, each));
    const area = points.reduce((sum, [x, y], at) => {
      const [nextX, nextY] = points[(at + 1) % points.length];

      return sum + x * nextY - nextX * y;
    }, 0);

    if (area > 0) {
      kept.push(...triangulatePolygon(points).flatMap((triangle) => triangle.map((each) => ring[each])));
    }
  }
  return kept.length ? weldHitMesh({ vertices: mesh.vertices, triangles: kept }) : undefined;
};
