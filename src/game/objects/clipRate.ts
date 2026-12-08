export interface ClipTiming {
  distance?: number;
  speedRange?: [number, number];
  usesWeaponTiming?: boolean;
}

export interface ClipPlayback {
  speed: number;
  naturalSeconds: number;
  frameSeconds: number;
  weaponCycle: number;
}

export const RATE_SCALE_LIMITS = [0.1, 8] as const;

const getSpeedFactor = (timing: ClipTiming | undefined): number => {
  const [low, high] = timing?.speedRange ?? [1, 1];
  const factor = (low + high) / 2;

  return Number.isFinite(low) && Number.isFinite(high) && high >= low && factor > 0 ? factor : 1;
};

export const getClipRateScale = (timing: ClipTiming | undefined, playback: ClipPlayback): number => {
  const { speed, naturalSeconds, frameSeconds, weaponCycle } = playback;
  let scale = getSpeedFactor(timing);

  if (timing?.usesWeaponTiming && weaponCycle > 0 && naturalSeconds > 0) {
    scale = naturalSeconds / weaponCycle;
  }

  const distance = timing?.distance;

  if (distance !== undefined && distance > 0 && speed > 0 && frameSeconds > 0) {
    const desired = distance / speed;

    if (Number.isFinite(desired) && desired > 0) {
      scale *= frameSeconds / desired;
    }
  }
  return Number.isFinite(scale) ? Math.min(Math.max(scale, RATE_SCALE_LIMITS[0]), RATE_SCALE_LIMITS[1]) : 1;
};
