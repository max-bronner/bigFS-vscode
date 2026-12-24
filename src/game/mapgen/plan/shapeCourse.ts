import type { WorldPoint } from '../layoutAnchors';
import { getValueNoise } from '../noise';
import { STATION_STEP } from './planWaterCourses';

const END_EASE = 200;

const SWING_SHARES = [1, 0.75, 0.5, 0.25];

const SWING_EASE = 3;

export const windLine = (points: readonly WorldPoint[], seed: number, reach: number, bend: number, isOpen: (at: number, moved: WorldPoint) => boolean = () => true): WorldPoint[] => {
  const last = points.length - 1;
  const swings = points.map((point, at) => {
    const [ax, ay] = points[Math.max(0, at - 1)];
    const [bx, by] = points[Math.min(last, at + 1)];
    const length = Math.hypot(bx - ax, by - ay) || 1;
    const along = at * STATION_STEP;
    const ease = Math.min(1, along / END_EASE, ((last - at) * STATION_STEP) / END_EASE);
    const swing = Math.max(-1, Math.min(1, (getValueNoise(along, 0, bend, seed) - 0.5) * 2.6 + (getValueNoise(along, 977, bend * 0.4, seed) - 0.5) * 0.7)) * reach * ease;

    return [(-(by - ay) / length) * swing, ((bx - ax) / length) * swing] as WorldPoint;
  });
  const shares = points.map(([x, y], at) => SWING_SHARES.find((share) => isOpen(at, [x + swings[at][0] * share, y + swings[at][1] * share])) ?? 0);

  return points.map(([x, y], at) => {
    if (!at || at === last) {
      return [x, y];
    }
    let share = 1;

    for (let near = Math.max(0, at - SWING_EASE); near <= Math.min(last, at + SWING_EASE); near++) {
      share = Math.min(share, shares[near] + (1 - shares[near]) * (Math.abs(near - at) / (SWING_EASE + 1)));
    }
    return [x + swings[at][0] * share, y + swings[at][1] * share];
  });
};

const SWAY_SCALES: [number, number] = [300, 130];

export const getWidthShare = (along: number, downstream: number, growth: readonly [number, number], sway: number, seed: number): number => {
  const swell = (getValueNoise(along, 0, SWAY_SCALES[0], seed) - 0.5) * 1.4 + (getValueNoise(along, 577, SWAY_SCALES[1], seed) - 0.5) * 0.9;

  return (growth[0] + (growth[1] - growth[0]) * downstream) * (1 + Math.max(-1, Math.min(1, swell)) * sway);
};
