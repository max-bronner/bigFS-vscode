import type { WorldPoint } from './layoutAnchors';

const ROCK_RADII: Readonly<Record<number, number>> = { 1: 29, 3: 34, 4: 28, 5: 37, 6: 25, 7: 20, 8: 25, 9: 22, 10: 15, 11: 14, 12: 7, 13: 37, 14: 28, 15: 50, 16: 30, 18: 30 };

const ROCK_RADIUS = 28;

const REST_SHARE = 0.7;
const DIRECTIONS = 8;

const SINK_SHARE = 0.4;
const SINK_MORE = 3;

export const getStoneRadius = (template: string): number => ROCK_RADII[Number(/^(?:Dark)?RockGrey(\d+)$/i.exec(template)?.[1])] ?? ROCK_RADIUS;

export const settleStone = (readGround: (point: WorldPoint) => number, [x, y]: WorldPoint, radius: number): number | undefined => {
  const middle = readGround([x, y]);
  let lowest = middle;

  for (let turn = 0; turn < DIRECTIONS; turn++) {
    const angle = (turn * Math.PI * 2) / DIRECTIONS;

    lowest = Math.min(lowest, readGround([x + Math.cos(angle) * radius * REST_SHARE, y + Math.sin(angle) * radius * REST_SHARE]));
  }
  return middle - lowest > radius * SINK_SHARE + SINK_MORE ? undefined : Math.round((lowest - middle) * 10) / 10;
};
