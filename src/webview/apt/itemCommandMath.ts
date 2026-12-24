import type { Rect } from '../../formats/apt/aptMovie';
import { union } from './scene';

export type Alignment = 'left' | 'centre' | 'right' | 'top' | 'middle' | 'bottom' | 'across' | 'down';

const SIDES: Record<Exclude<Alignment, 'across' | 'down'>, { axis: 0 | 1; of: (box: Rect) => number }> = {
  left: { axis: 0, of: ([left]) => left },
  centre: { axis: 0, of: ([left, , right]) => (left + right) / 2 },
  right: { axis: 0, of: ([, , right]) => right },
  top: { axis: 1, of: ([, top]) => top },
  middle: { axis: 1, of: ([, top, , bottom]) => (top + bottom) / 2 },
  bottom: { axis: 1, of: ([, , , bottom]) => bottom },
};

export const computeAlignment = (boxes: Rect[], alignment: Alignment): [number, number][] => {
  if (alignment === 'across' || alignment === 'down') {
    const axis = alignment === 'across' ? 0 : 1;
    const centres = boxes.map((box) => (box[axis] + box[axis + 2]) / 2);
    const order = centres.map((_, index) => index).sort((a, b) => centres[a] - centres[b]);
    const first = centres[order[0]];
    const step = (centres[order[order.length - 1]] - first) / (order.length - 1 || 1);
    const offsets = boxes.map((): [number, number] => [0, 0]);

    order.forEach((index, at) => (offsets[index][axis] = first + step * at - centres[index]));
    return offsets;
  }

  const { axis, of } = SIDES[alignment];
  const whole = union(boxes)!;

  return boxes.map((box) => {
    const offset: [number, number] = [0, 0];

    offset[axis] = of(whole) - of(box);
    return offset;
  });
};

export const listReorderSwaps = (depths: number[], from: number, to: number): [number, number][] => {
  const sorted = [...depths].sort((a, b) => a - b);
  const occupants = [...sorted];
  const wanted = sorted.filter((depth) => depth !== from);
  const swaps: [number, number][] = [];

  wanted.splice(sorted.indexOf(to), 0, from);
  wanted.forEach((depth, index) => {
    if (occupants[index] !== depth) {
      const at = occupants.indexOf(depth);

      swaps.push([sorted[index], sorted[at]]);
      [occupants[index], occupants[at]] = [occupants[at], occupants[index]];
    }
  });
  return swaps;
};
