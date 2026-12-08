import { CELL_SIZE } from '../../formats/map/mapGround';
import { getNeighbourSteps, type SurveyGround } from './surveyGround';

export const measureBottlenecks = (ground: SurveyGround): number[] => {
  const { columns, reached } = ground;
  const count = reached.length;
  const steps = getNeighbourSteps(columns);
  const clearance = new Int32Array(count).fill(-1);
  const queue = new Int32Array(count);
  let head = 0;
  let tail = 0;

  for (let cell = 0; cell < count; cell++) {
    if (!reached[cell]) {
      clearance[cell] = 0;
      queue[tail++] = cell;
    }
  }
  while (head < tail) {
    const cell = queue[head++];
    const x = cell % columns;

    for (const step of steps) {
      const next = cell + step;

      if (next >= 0 && next < count && Math.abs((next % columns) - x) <= 1 && clearance[next] < 0) {
        clearance[next] = clearance[cell] + 1;
        queue[tail++] = next;
      }
    }
  }

  const starts = ground.startCells.filter((cell) => cell >= 0 && reached[cell]);
  const widths: number[] = [];

  for (let from = 0; from < starts.length; from++) {
    const best = new Int32Array(count).fill(-1);
    const buckets: number[][] = [];
    const source = starts[from];

    best[source] = clearance[source];
    (buckets[clearance[source]] ??= []).push(source);
    for (let bucket = buckets.length - 1; bucket >= 0; bucket--) {
      const list = buckets[bucket];

      while (list?.length) {
        const cell = list.pop()!;

        if (best[cell] !== bucket) {
          continue;
        }
        const x = cell % columns;

        for (const step of steps) {
          const next = cell + step;

          if (next < 0 || next >= count || Math.abs((next % columns) - x) > 1 || !reached[next]) {
            continue;
          }
          const value = Math.min(bucket, clearance[next]);

          if (value > best[next]) {
            best[next] = value;
            (buckets[value] ??= []).push(next);
          }
        }
      }
    }
    for (let to = from + 1; to < starts.length; to++) {
      widths.push((2 * best[starts[to]] - 1) * CELL_SIZE);
    }
  }
  return widths;
};
