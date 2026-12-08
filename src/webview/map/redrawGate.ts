import type { AmbientMotion } from './terrainFrame';

export interface RedrawGate {
  isDue(key: string, seconds: number, interval?: number): boolean;
  reset(): void;
}

export const createRedrawGate = (interval = Infinity): RedrawGate => {
  let drawnKey: string | undefined;
  let drawnAt = 0;

  return {
    isDue(key, seconds, every = interval) {
      if (key === drawnKey && !(seconds - drawnAt >= every) && seconds >= drawnAt) {
        return false;
      }
      drawnKey = key;
      drawnAt = seconds;
      return true;
    },
    reset() {
      drawnKey = undefined;
    },
  };
};

export const STROKE_SHADOW_MS = 100;
export const STROKE_MIRROR_MS = 250;

export const getStrokeWait = (isStroking: boolean, drawnAt: number, now: number, intervalMs: number): number =>
  isStroking ? Math.max(0, drawnAt + intervalMs - now) : 0;

export const AMBIENT_SHADOW_SECONDS = 0.1;

export interface ClockMotion {
  isPaused: boolean;
  isSceneMoving: boolean;
  ambient: AmbientMotion;
}

export interface ClockRedraw {
  keepsDrawing: boolean;
  shadowInterval: number;
}

export const planClockRedraw = ({ isPaused, isSceneMoving, ambient }: ClockMotion): ClockRedraw => ({
  keepsDrawing: !isPaused && (isSceneMoving || ambient !== 'still'),
  shadowInterval: !isPaused && ambient === 'casters' ? AMBIENT_SHADOW_SECONDS : Infinity,
});
