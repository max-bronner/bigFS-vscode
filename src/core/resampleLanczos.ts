export type EdgeMode = 'clamp' | 'wrap';

export interface Plane {
  width: number;
  height: number;
  data: Float32Array;
}

const LOBES = 3;

const sinc = (x: number) => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));

const lanczos = (x: number) => (Math.abs(x) < LOBES ? sinc(x) * sinc(x / LOBES) : 0);

const reach = (at: number, size: number, edge: EdgeMode) =>
  edge === 'wrap' ? ((at % size) + size) % size : Math.min(size - 1, Math.max(0, at));

interface Taps {
  starts: Int32Array;
  counts: Int32Array;
  indices: Int32Array;
  weights: Float32Array;
}

const planTaps = (from: number, to: number, edge: EdgeMode): Taps => {
  const ratio = from / to;
  const stretch = Math.max(1, ratio);
  const support = LOBES * stretch;
  const most = Math.ceil(support) * 2 + 1;
  const starts = new Int32Array(to);
  const counts = new Int32Array(to);
  const indices = new Int32Array(to * most);
  const weights = new Float32Array(to * most);

  for (let target = 0; target < to; target++) {
    const centre = (target + 0.5) * ratio - 0.5;
    const first = Math.ceil(centre - support);
    const last = Math.floor(centre + support);
    const start = target * most;
    let count = 0;
    let total = 0;

    for (let source = first; source <= last && count < most; source++) {
      const weight = lanczos((source - centre) / stretch);

      if (weight !== 0) {
        indices[start + count] = reach(source, from, edge);
        weights[start + count] = weight;
        total += weight;
        count++;
      }
    }
    for (let at = start; at < start + count; at++) {
      weights[at] /= total;
    }
    starts[target] = start;
    counts[target] = count;
  }
  return { starts, counts, indices, weights };
};

export const resampleLanczos = (plane: Plane, width: number, height: number, edge: EdgeMode): Plane => {
  const across = planTaps(plane.width, width, edge);
  const down = planTaps(plane.height, height, edge);
  const rows = new Float32Array(width * plane.height);
  const data = new Float32Array(width * height);

  for (let y = 0; y < plane.height; y++) {
    const row = y * plane.width;

    for (let x = 0; x < width; x++) {
      const start = across.starts[x];
      let sum = 0;

      for (let at = start; at < start + across.counts[x]; at++) {
        sum += plane.data[row + across.indices[at]] * across.weights[at];
      }
      rows[y * width + x] = sum;
    }
  }
  for (let y = 0; y < height; y++) {
    const start = down.starts[y];

    for (let x = 0; x < width; x++) {
      let sum = 0;

      for (let at = start; at < start + down.counts[y]; at++) {
        sum += rows[down.indices[at] * width + x] * down.weights[at];
      }
      data[y * width + x] = sum;
    }
  }
  return { width, height, data };
};
