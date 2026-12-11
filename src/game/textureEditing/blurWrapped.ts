const PASSES = 3;

const blurAxis = (from: Float64Array, to: Float64Array, length: number, lines: number, along: number, across: number, radius: number) => {
  const size = 2 * radius + 1;

  for (let line = 0; line < lines; line++) {
    const base = line * across;
    let sum = 0;

    for (let offset = -radius; offset <= radius; offset++) {
      sum += from[base + (((offset % length) + length) % length) * along];
    }
    for (let index = 0; index < length; index++) {
      to[base + index * along] = sum / size;
      sum += from[base + ((index + radius + 1) % length) * along] - from[base + (((index - radius) % length) + length) % length * along];
    }
  }
};

export const blurWrapped = (values: Float64Array, width: number, height: number, radius: number): Float64Array => {
  const across = Math.max(0, Math.min(Math.floor((width - 1) / 2), Math.round(radius)));
  const down = Math.max(0, Math.min(Math.floor((height - 1) / 2), Math.round(radius)));
  let current = new Float64Array(values);
  let spare = new Float64Array(values.length);

  for (let pass = 0; pass < PASSES; pass++) {
    blurAxis(current, spare, width, height, 1, width, across);
    [current, spare] = [spare, current];
    blurAxis(current, spare, height, width, width, 1, down);
    [current, spare] = [spare, current];
  }
  return current;
};
