import type { Point } from './plane';

export const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

const FORWARD_GAP = 20;

const ARC_CLEARANCE = 24;

export const getWirePath = (from: Point, to: Point, top?: number): string => {
  const bend = Math.max(50, Math.abs(to.x - from.x) * 0.45);

  if (to.x >= from.x + FORWARD_GAP) {
    return `M${from.x},${from.y} C${from.x + bend},${from.y} ${to.x - bend},${to.y} ${to.x},${to.y}`;
  }

  const rise = 60 + Math.abs(to.y - from.y) * 0.2;
  const clear = top === undefined ? Infinity : (top - ARC_CLEARANCE - (from.y + to.y) / 8) / 0.75;
  const control = Math.min((from.y + to.y) / 2 - rise, clear);

  return `M${from.x},${from.y} C${from.x + bend},${control} ${to.x - bend},${control} ${to.x},${to.y}`;
};
