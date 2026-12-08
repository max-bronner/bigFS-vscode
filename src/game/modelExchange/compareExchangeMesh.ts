export interface PlacedMesh {
  positions: ArrayLike<number>;
  normals?: ArrayLike<number>;
  texcoords: ArrayLike<number>[];
  colors?: ArrayLike<number>;
  joints?: ArrayLike<number>;
  weights?: ArrayLike<number>;
  indices: ArrayLike<number>;
  triangleKeys: readonly string[];
}

const POSITION_TOLERANCE = 1e-3;
const CELL = 1e-2;
const NORMAL_TOLERANCE = 1e-2;
const TEXCOORD_TOLERANCE = 2e-4;
const COLOR_TOLERANCE = 4;
const MAX_TURNED_NORMALS = 6;
const TURNED_NORMAL_SHARE = 0.02;
const MOST_TURNED_SHARE = 0.25;
const WEIGHT_TOLERANCE = 1e-2;
const WHITE = 255 - COLOR_TOLERANCE;

export interface ExchangeMeshComparison {
  isSame: boolean;
  turnedNormals: number;
}

export const isWhiteColor = (colors: ArrayLike<number>, vertex: number): boolean =>
  colors[vertex * 4] >= WHITE && colors[vertex * 4 + 1] >= WHITE && colors[vertex * 4 + 2] >= WHITE && colors[vertex * 4 + 3] >= WHITE;

const findCentre = (mesh: PlacedMesh, triangle: number) =>
  [0, 1, 2].map(
    (axis) =>
      (mesh.positions[mesh.indices[triangle * 3] * 3 + axis] +
        mesh.positions[mesh.indices[triangle * 3 + 1] * 3 + axis] +
        mesh.positions[mesh.indices[triangle * 3 + 2] * 3 + axis]) /
      3,
  );

const toCell = (centre: number[], offset: readonly number[] = [0, 0, 0]) =>
  centre.map((value, axis) => Math.floor(value / CELL) + offset[axis]).join(',');

const OFFSETS = [-1, 0, 1].flatMap((x) => [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((z) => [x, y, z])));

const isClose = (a: ArrayLike<number>, at: number, b: ArrayLike<number>, bt: number, width: number, tolerance: number) => {
  for (let axis = 0; axis < width; axis++) {
    const left = a[at * width + axis];
    const right = b[bt * width + axis];

    if (left === right || (Number.isNaN(left) && Number.isNaN(right))) {
      continue;
    }
    if (!(Math.abs(left - right) <= tolerance)) {
      return false;
    }
  }
  return true;
};

const listInfluences = (mesh: PlacedMesh, vertex: number) => {
  const found = new Map<number, number>();

  for (let slot = 0; slot < 4; slot++) {
    const weight = mesh.weights![vertex * 4 + slot];

    if (weight > WEIGHT_TOLERANCE / 2) {
      const joint = mesh.joints![vertex * 4 + slot];

      found.set(joint, (found.get(joint) ?? 0) + weight);
    }
  }
  return found;
};

const isSameNormal = (a: PlacedMesh, va: number, b: PlacedMesh, vb: number): boolean =>
  !a.normals || (!!b.normals && isClose(a.normals, va, b.normals, vb, 3, NORMAL_TOLERANCE));

const isSameCorner = (a: PlacedMesh, va: number, b: PlacedMesh, vb: number): boolean => {
  if (a.texcoords.some((set, index) => !b.texcoords[index] || !isClose(set, va, b.texcoords[index], vb, 2, TEXCOORD_TOLERANCE))) {
    return false;
  }
  if (a.colors && (!b.colors || !isClose(a.colors, va, b.colors, vb, 4, COLOR_TOLERANCE))) {
    return false;
  }
  if (!a.colors && b.colors && !isWhiteColor(b.colors, vb)) {
    return false;
  }
  if (!a.joints !== !b.joints) {
    return false;
  }
  if (a.joints && b.joints) {
    const left = listInfluences(a, va);
    const right = listInfluences(b, vb);

    if (left.size !== right.size || [...left].some(([joint, weight]) => !(Math.abs((right.get(joint) ?? -1) - weight) <= WEIGHT_TOLERANCE))) {
      return false;
    }
  }
  return true;
};

const alignTriangle = (expected: PlacedMesh, a: number, returned: PlacedMesh, b: number): number => {
  if ((expected.triangleKeys[a] ?? '') !== (returned.triangleKeys[b] ?? '')) {
    return -1;
  }
  const left = [0, 1, 2].map((corner) => expected.indices[a * 3 + corner]);
  const right = [0, 1, 2].map((corner) => returned.indices[b * 3 + corner]);

  return [0, 1, 2].find((start) =>
    left.every((vertex, corner) => {
      const other = right[(start + corner) % 3];

      return isClose(expected.positions, vertex, returned.positions, other, 3, POSITION_TOLERANCE) && isSameCorner(expected, vertex, returned, other);
    }),
  ) ?? -1;
};

const listKeptTriangles = (mesh: PlacedMesh): number[] => {
  const seen = new Set<string>();
  const kept: number[] = [];

  for (let triangle = 0; triangle < mesh.indices.length / 3; triangle++) {
    const corners = [mesh.indices[triangle * 3], mesh.indices[triangle * 3 + 1], mesh.indices[triangle * 3 + 2]];
    const key = [...corners].sort((a, b) => a - b).join(',');

    if (corners[0] !== corners[1] && corners[1] !== corners[2] && corners[0] !== corners[2] && !seen.has(key)) {
      seen.add(key);
      kept.push(triangle);
    }
  }
  return kept;
};

export const compareExchangeMesh = (expected: PlacedMesh, returned: PlacedMesh): ExchangeMeshComparison => {
  const expectedTriangles = listKeptTriangles(expected);
  const returnedTriangles = listKeptTriangles(returned);
  const different = { isSame: false, turnedNormals: 0 };

  if (expectedTriangles.length !== returnedTriangles.length || returned.texcoords.length > expected.texcoords.length) {
    return different;
  }
  const cells = new Map<string, number[]>();

  for (const triangle of expectedTriangles) {
    const cell = toCell(findCentre(expected, triangle));
    const list = cells.get(cell);

    if (list) {
      list.push(triangle);
    } else {
      cells.set(cell, [triangle]);
    }
  }
  const used = new Uint8Array(expected.indices.length / 3);
  let turnedNormals = 0;

  for (const triangle of returnedTriangles) {
    const centre = findCentre(returned, triangle);
    let found = false;

    for (const offset of OFFSETS) {
      for (const candidate of cells.get(toCell(centre, offset)) ?? []) {
        const start = used[candidate] ? -1 : alignTriangle(expected, candidate, returned, triangle);

        if (start >= 0) {
          used[candidate] = 1;
          found = true;
          for (let corner = 0; corner < 3; corner++) {
            if (!isSameNormal(expected, expected.indices[candidate * 3 + corner], returned, returned.indices[triangle * 3 + ((start + corner) % 3)])) {
              turnedNormals++;
            }
          }
          break;
        }
      }
      if (found) {
        break;
      }
    }
    if (!found) {
      return different;
    }
  }
  const corners = expectedTriangles.length * 3;
  const allowed = Math.min(Math.max(MAX_TURNED_NORMALS, corners * TURNED_NORMAL_SHARE), corners * MOST_TURNED_SHARE);

  return { isSame: turnedNormals <= allowed, turnedNormals };
};
