import type { BandMode } from '../../../game/mapbrush/mapBrush';
import type { BrushPoint } from './brushEngine';

export interface BandRuler {
  readonly mode: BandMode;
  readonly path: readonly BrushPoint[];
  moveTo(at: BrushPoint): void;
  takeBack(): void;
  claimCell(x: number, y: number): number | undefined;
  measure(x: number, y: number): number;
  isAhead(x: number, y: number, dab: number): boolean;
}

const MEASURED_SEGMENTS = 32;

const getSegmentDistance = (x: number, y: number, a: BrushPoint, b: BrushPoint): number => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = dx * dx + dy * dy;
  const t = length ? Math.min(Math.max(((x - a[0]) * dx + (y - a[1]) * dy) / length, 0), 1) : 0;

  return Math.hypot(a[0] + dx * t - x, a[1] + dy * t - y);
};

export const createBandRuler = (mode: BandMode, width: number, height: number): BandRuler => {
  const path: BrushPoint[] = [];
  let nearest: Float32Array | undefined;

  const getCurrent = (): [BrushPoint, BrushPoint] | undefined => {
    const last = path.at(-1);

    return last && [path.at(-2) ?? last, last];
  };

  return {
    mode,
    path,
    moveTo(at) {
      path.push([at[0], at[1]]);
    },
    takeBack() {
      path.pop();
    },
    claimCell(x, y) {
      const current = getCurrent();

      if (!current) {
        return undefined;
      }
      if (mode === 'radial') {
        return Math.hypot(x - current[1][0], y - current[1][1]);
      }
      if (x < 0 || y < 0 || x >= width || y >= height) {
        return undefined;
      }
      nearest ??= new Float32Array(width * height).fill(Infinity);

      const at = y * width + x;
      const distance = getSegmentDistance(x, y, current[0], current[1]);

      if (distance >= nearest[at] - 1e-4) {
        return undefined;
      }
      nearest[at] = distance;
      return distance;
    },
    measure(x, y) {
      const last = path.at(-1);

      if (!last) {
        return Infinity;
      }
      if (mode === 'radial' || path.length === 1) {
        return Math.hypot(x - last[0], y - last[1]);
      }

      let distance = Infinity;

      for (let at = path.length - 1; at > 0 && at >= path.length - MEASURED_SEGMENTS; at--) {
        distance = Math.min(distance, getSegmentDistance(x, y, path[at - 1], path[at]));
      }
      return distance;
    },
    isAhead(x, y, dab) {
      const from = path[dab === 0 ? 0 : dab - 1];
      const to = path[dab === 0 ? 1 : dab];

      if (!from || !to) {
        return false;
      }

      const dx = to[0] - from[0];
      const dy = to[1] - from[1];

      return (dx !== 0 || dy !== 0) && (x - path[dab][0]) * dx + (y - path[dab][1]) * dy > 0;
    },
  };
};
