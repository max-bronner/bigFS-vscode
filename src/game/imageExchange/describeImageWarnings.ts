import { l10n } from '../../core/l10n';
import type { ImageWarning } from './convertImageSave';

export const describeImageWarnings = (warnings: readonly ImageWarning[]): string[] =>
  warnings.map((warning) => {
    switch (warning.kind) {
      case 'resized':
        return l10n.t('The size changed from {0}×{1} to {2}×{3}; INI coordinates that cut images from it, such as MappedImage Coords, may need the new size.', warning.from.width, warning.from.height, warning.to.width, warning.to.height);
      case 'notPowerOfTwo':
        return l10n.t('{0}×{1} is not a power of two on each side, which the game may refuse or draw blurred.', warning.to.width, warning.to.height);
      case 'alphaAdded':
        return l10n.t('The image now has see-through pixels the original had none of.');
      case 'alphaRemoved':
        return l10n.t('The image no longer has the see-through pixels the original had.');
    }
  });
