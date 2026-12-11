import type { RgbaImage } from '../../formats/texture/textureTools';
import { transposeImage } from './transposeImage';
import { wrapImage } from './wrapImage';

const SEARCH_ROWS = 256;
const SEARCH_COLUMNS = 160;
const EDGE_PENALTY = 1e9;

const getError = (a: Uint8Array, at: number, b: Uint8Array, bt: number): number => {
  const red = a[at] - b[bt];
  const green = a[at + 1] - b[bt + 1];
  const blue = a[at + 2] - b[bt + 2];

  return red * red + green * green + blue * blue;
};

export const findWrappedCut = (errors: Float64Array, columns: number, rows: number): Int32Array => {
  const path = new Int32Array(rows);

  if (columns <= 1 || rows === 0) {
    return path;
  }
  let costs = new Float64Array(columns);
  let next = new Float64Array(columns);
  const run = (start: number, steps?: Int8Array): number => {
    costs.fill(Infinity);
    costs[start] = errors[start];
    for (let y = 1; y < rows; y++) {
      for (let column = 0; column < columns; column++) {
        let best = costs[column];
        let step = 0;

        if (column > 0 && costs[column - 1] < best) {
          best = costs[column - 1];
          step = -1;
        }
        if (column < columns - 1 && costs[column + 1] < best) {
          best = costs[column + 1];
          step = 1;
        }
        next[column] = best + errors[y * columns + column];
        if (steps) {
          steps[y * columns + column] = step;
        }
      }
      [costs, next] = [next, costs];
    }
    let end = Infinity;

    for (let column = Math.max(0, start - 1); column <= Math.min(columns - 1, start + 1); column++) {
      end = Math.min(end, costs[column]);
    }
    return end;
  };
  let bestStart = 0;
  let bestCost = Infinity;

  for (let start = 0; start < columns; start++) {
    const cost = run(start);

    if (cost < bestCost) {
      bestCost = cost;
      bestStart = start;
    }
  }
  const steps = new Int8Array(rows * columns);

  run(bestStart, steps);
  let column = bestStart;

  for (let candidate = Math.max(0, bestStart - 1); candidate <= Math.min(columns - 1, bestStart + 1); candidate++) {
    if (costs[candidate] < costs[column]) {
      column = candidate;
    }
  }
  for (let y = rows - 1; y >= 0; y--) {
    path[y] = column;
    column += steps[y * columns + column];
  }
  return path;
};

const getStripWeight = (inside: number): number => Math.min(1, Math.max(0, (inside + 2.5) / 5));

const quiltColumns = (image: RgbaImage, band: number): RgbaImage => {
  const { width, height, pixels } = image;
  const strip = Math.max(4, Math.min(Math.floor(width / 2), Math.round(band)));

  if (width < 8 || height < 2) {
    return image;
  }
  const shift = Math.floor(width / 2);
  const wrapped = wrapImage(image, shift, 0).pixels;
  const half = Math.floor(strip / 2);
  const seamX = width - shift;
  const left = seamX - half;
  const overlap = Math.max(1, Math.floor((strip - 2) / 3));
  const right = left + strip - overlap;
  const rowStep = Math.max(1, Math.floor(height / SEARCH_ROWS));
  const columnStep = Math.max(1, Math.floor((width - strip) / SEARCH_COLUMNS));
  let source = 0;
  let sourceError = Infinity;

  for (let candidate = 0; candidate + strip <= width; candidate += columnStep) {
    let error = 0;

    for (let y = 0; y < height && error < sourceError; y += rowStep) {
      const row = y * width;

      for (let column = 0; column < overlap; column++) {
        error += getError(wrapped, (row + left + column) * 4, pixels, (row + candidate + column) * 4);
        error += getError(wrapped, (row + right + column) * 4, pixels, (row + candidate + strip - overlap + column) * 4);
      }
    }
    if (error < sourceError) {
      sourceError = error;
      source = candidate;
    }
  }
  const leftErrors = new Float64Array(height * overlap);
  const rightErrors = new Float64Array(height * overlap);

  for (let y = 0; y < height; y++) {
    const row = y * width;

    for (let column = 0; column < overlap; column++) {
      leftErrors[y * overlap + column] = getError(wrapped, (row + left + column) * 4, pixels, (row + source + column) * 4);
      rightErrors[y * overlap + column] = getError(wrapped, (row + right + column) * 4, pixels, (row + source + strip - overlap + column) * 4);
    }
  }
  if (overlap >= 6) {
    for (let index = 0; index < leftErrors.length; index++) {
      const column = index % overlap;

      if (column < 2 || column >= overlap - 2) {
        leftErrors[index] += EDGE_PENALTY;
        rightErrors[index] += EDGE_PENALTY;
      }
    }
  }
  const leftCut = findWrappedCut(leftErrors, overlap, height);
  const rightCut = findWrappedCut(rightErrors, overlap, height);
  const out = new Uint8Array(wrapped);

  for (let y = 0; y < height; y++) {
    const row = y * width;

    for (let column = 0; column < strip; column++) {
      const weight =
        column < overlap
          ? getStripWeight(column - leftCut[y])
          : column >= strip - overlap
            ? getStripWeight(rightCut[y] - (column - strip + overlap))
            : 1;
      const at = (row + left + column) * 4;
      const from = (row + source + column) * 4;

      for (let channel = 0; channel < 4; channel++) {
        out[at + channel] = Math.round(wrapped[at + channel] * (1 - weight) + pixels[from + channel] * weight);
      }
    }
  }
  return wrapImage({ width, height, pixels: out }, -shift, 0);
};

export const quiltWrapSeams = (image: RgbaImage, band: number): RgbaImage => {
  const sideways = quiltColumns(image, band);

  return transposeImage(quiltColumns(transposeImage(sideways), band));
};
