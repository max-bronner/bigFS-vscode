export interface OverlayGrid {
  originX: number;
  originY: number;
  columns: number;
  rows: number;
  cellSize: number;
}

export type OverlayColour = readonly [number, number, number, number];

export const getOverlayGrid = (width: number, height: number, border: number, cellSize: number): OverlayGrid => ({
  originX: -border * cellSize,
  originY: -border * cellSize,
  columns: Math.max(1, width - 1),
  rows: Math.max(1, height - 1),
  cellSize,
});

export const createOverlayPixels = (grid: OverlayGrid): Uint8Array => new Uint8Array(grid.columns * grid.rows * 4);

export const getOverlayTransform = (grid: OverlayGrid): [number, number, number, number] => {
  const width = grid.columns * grid.cellSize;
  const height = grid.rows * grid.cellSize;

  return [1 / width, 1 / height, -grid.originX / width, -grid.originY / height];
};

const blendTexel = (pixels: Uint8Array, at: number, [r, g, b, a]: OverlayColour) => {
  const top = a / 255;
  const under = pixels[at + 3] / 255;
  const alpha = top + under * (1 - top);

  if (alpha <= 0) {
    return;
  }
  pixels[at] = Math.round((r * top + pixels[at] * under * (1 - top)) / alpha);
  pixels[at + 1] = Math.round((g * top + pixels[at + 1] * under * (1 - top)) / alpha);
  pixels[at + 2] = Math.round((b * top + pixels[at + 2] * under * (1 - top)) / alpha);
  pixels[at + 3] = Math.round(alpha * 255);
};

export interface EdgeBand {
  cells: number;
  alpha: number;
}

const CHAMFER_STRAIGHT = 3;
const CHAMFER_DIAGONAL = 4;

export const fillPolygon = (
  pixels: Uint8Array,
  grid: OverlayGrid,
  points: readonly (readonly [number, number])[],
  colour: OverlayColour,
  band?: EdgeBand,
): void => {
  if (points.length < 3 || colour[3] <= 0) {
    return;
  }

  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  const firstRow = Math.max(0, Math.floor((Math.min(...ys) - grid.originY) / grid.cellSize));
  const lastRow = Math.min(grid.rows - 1, Math.ceil((Math.max(...ys) - grid.originY) / grid.cellSize));
  const firstColumn = Math.max(0, Math.floor((Math.min(...xs) - grid.originX) / grid.cellSize));
  const lastColumn = Math.min(grid.columns - 1, Math.ceil((Math.max(...xs) - grid.originX) / grid.cellSize));

  if (firstRow > lastRow || firstColumn > lastColumn) {
    return;
  }

  const width = lastColumn - firstColumn + 3;
  const height = lastRow - firstRow + 3;
  const inside = new Uint8Array(width * height);
  const crossings: number[] = [];

  for (let row = firstRow; row <= lastRow; row++) {
    const y = grid.originY + (row + 0.5) * grid.cellSize;

    crossings.length = 0;
    for (let at = 0, back = points.length - 1; at < points.length; back = at++) {
      const [ax, ay] = points[at];
      const [bx, by] = points[back];

      if (ay > y !== by > y) {
        crossings.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
      }
    }
    crossings.sort((a, b) => a - b);
    for (let pair = 0; pair + 1 < crossings.length; pair += 2) {
      const from = Math.max(firstColumn, Math.ceil((crossings[pair] - grid.originX) / grid.cellSize - 0.5));
      const to = Math.min(lastColumn, Math.floor((crossings[pair + 1] - grid.originX) / grid.cellSize - 0.5));

      for (let column = from; column <= to; column++) {
        inside[(row - firstRow + 1) * width + column - firstColumn + 1] = 1;
      }
    }
  }

  const distance = band && band.cells > 0 ? measureFromEdge(inside, width, height, (band.cells + 1) * CHAMFER_STRAIGHT) : undefined;

  for (let row = firstRow; row <= lastRow; row++) {
    for (let column = firstColumn; column <= lastColumn; column++) {
      const local = (row - firstRow + 1) * width + column - firstColumn + 1;

      if (!inside[local]) {
        continue;
      }

      let alpha = colour[3];

      if (band && distance) {
        const depth = 1 - (distance[local] / CHAMFER_STRAIGHT - 1) / band.cells;

        if (depth > 0) {
          alpha = Math.round(colour[3] + (band.alpha - colour[3]) * Math.min(depth, 1));
        }
      }
      blendTexel(pixels, (row * grid.columns + column) * 4, [colour[0], colour[1], colour[2], alpha]);
    }
  }
};

const measureFromEdge = (inside: Uint8Array, width: number, height: number, cap: number): Uint16Array => {
  const distance = new Uint16Array(inside.length);

  for (let at = 0; at < inside.length; at++) {
    distance[at] = inside[at] ? cap : 0;
  }

  const relax = (at: number, from: number, step: number) => {
    if (distance[from] + step < distance[at]) {
      distance[at] = distance[from] + step;
    }
  };

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const at = y * width + x;

      if (inside[at]) {
        relax(at, at - 1, CHAMFER_STRAIGHT);
        relax(at, at - width, CHAMFER_STRAIGHT);
        relax(at, at - width - 1, CHAMFER_DIAGONAL);
        relax(at, at - width + 1, CHAMFER_DIAGONAL);
      }
    }
  }
  for (let y = height - 2; y >= 1; y--) {
    for (let x = width - 2; x >= 1; x--) {
      const at = y * width + x;

      if (inside[at]) {
        relax(at, at + 1, CHAMFER_STRAIGHT);
        relax(at, at + width, CHAMFER_STRAIGHT);
        relax(at, at + width + 1, CHAMFER_DIAGONAL);
        relax(at, at + width - 1, CHAMFER_DIAGONAL);
      }
    }
  }
  return distance;
};
