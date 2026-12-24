const REACH = 2;

const LEAST_SPIKE = 30;

const sweep = (heights: Float32Array, width: number, height: number, pick: (a: number, b: number) => number): Float32Array => {
  const along = (from: Float32Array, step: number, length: number, at: (line: number, index: number) => number, lines: number) => {
    const out = new Float32Array(from.length);

    for (let line = 0; line < lines; line++) {
      for (let index = 0; index < length; index++) {
        let value = from[at(line, index)];

        for (let other = Math.max(0, index - REACH); other <= Math.min(length - 1, index + REACH); other++) {
          value = pick(value, from[at(line, index) + (other - index) * step]);
        }
        out[at(line, index)] = value;
      }
    }
    return out;
  };
  const rows = along(heights, 1, width, (row, column) => row * width + column, height);

  return along(rows, width, height, (column, row) => row * width + column, width);
};

export const pareSpikes = (heights: Float32Array, width: number, height: number, isKept: (at: number) => boolean = () => false): number => {
  const opened = sweep(sweep(heights, width, height, Math.min), width, height, Math.max);
  let pared = 0;

  for (let at = 0; at < heights.length; at++) {
    if (heights[at] - opened[at] > LEAST_SPIKE && !isKept(at)) {
      heights[at] = opened[at];
      pared++;
    }
  }
  return pared;
};
