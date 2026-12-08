export interface CellGroup {
  count: number;
  centre: number;
  cells: Int32Array;
}

export const groupCells = (mask: ArrayLike<number>, columns: number, rows: number): CellGroup[] => {
  const cellCount = Math.min(mask.length, columns * rows);
  const seen = new Uint8Array(cellCount);
  const queue = new Int32Array(cellCount);
  const groups: CellGroup[] = [];

  for (let seed = 0; seed < cellCount; seed++) {
    if (!mask[seed] || seen[seed]) {
      continue;
    }
    let head = 0;
    let tail = 0;
    let sumX = 0;
    let sumY = 0;

    seen[seed] = 1;
    queue[tail++] = seed;
    while (head < tail) {
      const cell = queue[head++];
      const column = cell % columns;
      const row = (cell - column) / columns;

      sumX += column;
      sumY += row;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const c = column + dx;
          const r = row + dy;
          const neighbour = r * columns + c;

          if ((dx || dy) && c >= 0 && r >= 0 && c < columns && r < rows && mask[neighbour] && !seen[neighbour]) {
            seen[neighbour] = 1;
            queue[tail++] = neighbour;
          }
        }
      }
    }
    const cells = queue.slice(0, tail);
    const meanX = sumX / tail;
    const meanY = sumY / tail;
    let centre = seed;
    let nearest = Infinity;

    for (const cell of cells) {
      const column = cell % columns;
      const distance = (column - meanX) ** 2 + ((cell - column) / columns - meanY) ** 2;

      if (distance < nearest) {
        nearest = distance;
        centre = cell;
      }
    }
    groups.push({ count: tail, centre, cells });
  }
  return groups.sort((a, b) => b.count - a.count);
};
