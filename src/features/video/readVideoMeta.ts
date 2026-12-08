import { l10n } from '../../core/l10n';
export interface VideoMeta {
  width: number;
  height: number;
  duration: number;
}

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0;

export const readVideoMeta = ({
  width,
  height,
  duration,
}: {
  width?: unknown;
  height?: unknown;
  duration?: unknown;
}): VideoMeta => {
  if (!isCount(width) || !isCount(height)) {
    throw new Error(l10n.t('there is no video in it, only sound or nothing the browser engine shows'));
  }
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) {
    throw new Error(l10n.t('it does not say how long it is; install FFmpeg to read it, or save it again from a video editor'));
  }
  return { width, height, duration };
};
