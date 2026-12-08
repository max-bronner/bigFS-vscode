import { getNeighbourSteps, type SurveyGround } from './surveyGround';

const FLAT_SLOPE = 0.12;

const BIN = 4;

const PEAK_REACH = 4;

const MASS_REACH = 3;

const LAYER_SHARE = 0.04;

const RAMP_CLEARANCE = 4;

const MIN_RAMP_CELLS = 6;

const MIN_GRADIENT = 0.05;

const MIN_STEP = 12;

export interface SurveyLayer {
  height: number;
  share: number;
}

export interface SurveyRamp {
  low: number;
  high: number;
  gradient: number;
  length: number;
  cells: number;
  widthCells: number;
}

export const measureLayers = (ground: SurveyGround): SurveyLayer[] => {
  const histogram = new Map<number, number>();

  for (let cell = 0; cell < ground.reached.length; cell++) {
    if (ground.reached[cell] && ground.slope[cell] < FLAT_SLOPE) {
      const bin = Math.floor(ground.cellHeight[cell] / BIN);

      histogram.set(bin, (histogram.get(bin) ?? 0) + 1);
    }
  }
  const smooth = (bin: number) => (histogram.get(bin - 1) ?? 0) * 0.5 + (histogram.get(bin) ?? 0) + (histogram.get(bin + 1) ?? 0) * 0.5;
  const layers: SurveyLayer[] = [];

  for (const bin of [...histogram.keys()].sort((a, b) => a - b)) {
    const value = smooth(bin);
    let isPeak = true;
    let mass = 0;

    for (let offset = -PEAK_REACH; offset <= PEAK_REACH; offset++) {
      if (offset && smooth(bin + offset) > value) {
        isPeak = false;
      }
    }
    for (let offset = -MASS_REACH; offset <= MASS_REACH; offset++) {
      mass += histogram.get(bin + offset) ?? 0;
    }
    if (isPeak && mass / Math.max(1, ground.reachedCount) > LAYER_SHARE) {
      layers.push({ height: (bin + 0.5) * BIN, share: Math.round((mass / ground.reachedCount) * 1000) / 1000 });
    }
  }
  return layers;
};

export const measureRamps = (ground: SurveyGround, layers: readonly SurveyLayer[]): SurveyRamp[] => {
  const { columns, reached, cellHeight, slope } = ground;
  const count = reached.length;
  const steps = getNeighbourSteps(columns);
  const queue = new Int32Array(count);
  const ramps: SurveyRamp[] = [];

  for (let at = 0; at + 1 < layers.length; at++) {
    const low = layers[at].height;
    const high = layers[at + 1].height;

    if (high - low < MIN_STEP) {
      continue;
    }
    const isBetween = (cell: number) => reached[cell] === 1 && cellHeight[cell] > low + RAMP_CLEARANCE && cellHeight[cell] < high - RAMP_CLEARANCE;
    const seen = new Uint8Array(count);

    for (let seed = 0; seed < count; seed++) {
      if (seen[seed] || !isBetween(seed)) {
        continue;
      }
      let head = 0;
      let tail = 0;
      let touchesLow = false;
      let touchesHigh = false;
      let middle = 0;

      seen[seed] = 1;
      queue[tail++] = seed;
      while (head < tail) {
        const cell = queue[head++];
        const x = cell % columns;

        if (Math.abs(cellHeight[cell] - (low + high) / 2) < 2.5) {
          middle++;
        }
        for (const step of steps) {
          const next = cell + step;

          if (next < 0 || next >= count || Math.abs((next % columns) - x) > 1 || !reached[next]) {
            continue;
          }
          touchesLow ||= cellHeight[next] <= low + RAMP_CLEARANCE;
          touchesHigh ||= cellHeight[next] >= high - RAMP_CLEARANCE;
          if (!seen[next] && isBetween(next)) {
            seen[next] = 1;
            queue[tail++] = next;
          }
        }
      }
      if (touchesLow && touchesHigh && tail >= MIN_RAMP_CELLS) {
        const slopes = Array.from(queue.subarray(0, tail), (cell) => slope[cell]).sort((a, b) => a - b);
        const gradient = slopes[Math.floor(slopes.length / 2)];

        if (gradient < MIN_GRADIENT) {
          continue;
        }
        ramps.push({
          low,
          high,
          gradient: Math.round(gradient * 1000) / 1000,
          length: Math.round((high - low) / Math.max(gradient, 0.01)),
          cells: tail,
          widthCells: middle,
        });
      }
    }
  }
  return ramps;
};
