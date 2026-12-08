export interface NearestVertices {
  found: Uint32Array;
  unsearched: number;
}

const MAX_WORK = 200_000_000;
const PER_CELL = 2;

const key = (values: ArrayLike<number>, vertex: number) =>
  `${Math.fround(values[vertex * 3])},${Math.fround(values[vertex * 3 + 1])},${Math.fround(values[vertex * 3 + 2])}`;

const isFinitePoint = (values: ArrayLike<number>, vertex: number) =>
  Number.isFinite(values[vertex * 3]) && Number.isFinite(values[vertex * 3 + 1]) && Number.isFinite(values[vertex * 3 + 2]);

export const findNearestVertices = (positions: ArrayLike<number>, original: ArrayLike<number>): NearestVertices => {
  const count = Math.floor(positions.length / 3);
  const originalCount = Math.floor(original.length / 3);
  const found = new Uint32Array(count);
  const exact = new Map<string, number>();

  for (let vertex = originalCount - 1; vertex >= 0; vertex--) {
    exact.set(key(original, vertex), vertex);
  }
  const placed = Array.from({ length: originalCount }, (_value, vertex) => vertex).filter((vertex) => isFinitePoint(original, vertex));

  if (!placed.length) {
    return { found, unsearched: 0 };
  }
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];

  for (const vertex of placed) {
    for (let axis = 0; axis < 3; axis++) {
      low[axis] = Math.min(low[axis], original[vertex * 3 + axis]);
      high[axis] = Math.max(high[axis], original[vertex * 3 + axis]);
    }
  }
  const extent = high.map((value, axis) => value - low[axis]);
  const volume = extent.map((value) => Math.max(value, 1e-6)).reduce((total, value) => total * value, 1);
  const size = Math.max(Math.cbrt((volume * PER_CELL) / placed.length), 1e-6);
  const cells = extent.map((value) => Math.min(Math.max(1, Math.ceil(value / size)), 1024)) as [number, number, number];
  const cellOf = (value: number, axis: number) => Math.min(cells[axis] - 1, Math.max(0, Math.floor((value - low[axis]) / size)));
  const indexOf = (x: number, y: number, z: number) => x + cells[0] * (y + cells[1] * z);
  const starts = new Uint32Array(cells[0] * cells[1] * cells[2] + 1);
  const cellOfVertex = placed.map((vertex) =>
    indexOf(cellOf(original[vertex * 3], 0), cellOf(original[vertex * 3 + 1], 1), cellOf(original[vertex * 3 + 2], 2)),
  );

  cellOfVertex.forEach((cell) => starts[cell + 1]++);
  for (let cell = 1; cell < starts.length; cell++) {
    starts[cell] += starts[cell - 1];
  }
  const sorted = new Uint32Array(placed.length);
  const next = starts.slice(0, -1);

  placed.forEach((vertex, at) => (sorted[next[cellOfVertex[at]]++] = vertex));
  let work = 0;
  let unsearched = 0;

  for (let vertex = 0; vertex < count; vertex++) {
    const match = exact.get(key(positions, vertex));

    if (match !== undefined || !isFinitePoint(positions, vertex)) {
      found[vertex] = match ?? 0;
      continue;
    }
    const p = [positions[vertex * 3], positions[vertex * 3 + 1], positions[vertex * 3 + 2]];
    const home = p.map((value, axis) => cellOf(value, axis));
    let best = -1;
    let bestDistance = Infinity;
    let isCut = false;

    for (let ring = 0; ring <= Math.max(...cells) && !(bestDistance <= (ring - 1) * size * ((ring - 1) * size)); ring++) {
      const range = (axis: number) => [Math.max(-ring, -home[axis]), Math.min(ring, cells[axis] - 1 - home[axis])];
      const [[x0, x1], [y0, y1], [z0, z1]] = [range(0), range(1), range(2)];

      for (let dz = z0; dz <= z1 && !isCut; dz++) {
        for (let dy = y0; dy <= y1 && !isCut; dy++) {
          for (let dx = x0; dx <= x1; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) !== ring) {
              continue;
            }
            const cell = indexOf(home[0] + dx, home[1] + dy, home[2] + dz);

            work += 1 + starts[cell + 1] - starts[cell];
            for (let at = starts[cell]; at < starts[cell + 1]; at++) {
              const other = sorted[at];
              const distance =
                (p[0] - original[other * 3]) ** 2 + (p[1] - original[other * 3 + 1]) ** 2 + (p[2] - original[other * 3 + 2]) ** 2;

              if (distance < bestDistance || (distance === bestDistance && other < best)) {
                bestDistance = distance;
                best = other;
              }
            }
          }
          isCut = work > MAX_WORK;
        }
      }
      if (isCut) {
        break;
      }
    }
    unsearched += isCut ? 1 : 0;
    found[vertex] = Math.max(best, 0);
  }
  return { found, unsearched };
};
