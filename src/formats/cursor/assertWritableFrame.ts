import type { CursorFrame } from './cursorFrame';
import { l10n } from '../../core/l10n';

const MAX_ENTRY_SIDE = 256;

export const assertWritableFrame = (frame: CursorFrame, label: string) => {
  const { width, height, hotspotX, hotspotY, pixels } = frame;

  if (
    width < 1 ||
    height < 1 ||
    width > MAX_ENTRY_SIDE ||
    height > MAX_ENTRY_SIDE
  ) {
    throw new Error(
      l10n.t('{0} is {1}x{2}; a cursor is 1 to {3} pixels a side', label, width, height, MAX_ENTRY_SIDE),
    );
  }

  if (pixels.length !== width * height * 4) {
    throw new Error(
      l10n.t('{0} holds the wrong number of pixels for {1}x{2}', label, width, height),
    );
  }

  if (hotspotX < 0 || hotspotY < 0 || hotspotX >= width || hotspotY >= height) {
    throw new Error(
      l10n.t('{0} has its hotspot at {1},{2}, outside the image', label, hotspotX, hotspotY),
    );
  }
};
