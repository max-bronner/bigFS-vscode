import type { WorldPoint } from './layoutAnchors';

export const smoothLine = (points: readonly WorldPoint[], rounds: number): WorldPoint[] => {
  let line = [...points];

  for (let round = 0; round < rounds; round++) {
    const next: WorldPoint[] = [line[0]];

    for (let at = 0; at < line.length - 1; at++) {
      const [a, b] = [line[at], line[at + 1]];

      next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    next.push(line[line.length - 1]);
    line = next;
  }
  return line;
};
