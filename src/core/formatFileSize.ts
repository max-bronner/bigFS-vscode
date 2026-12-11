import { l10n } from './l10n';

export const formatFileSize = (size: number): string =>
  size < 1024
    ? l10n.t('{0} bytes', size)
    : size < 1024 * 1024
      ? `${(size / 1024).toFixed(1)} KB`
      : `${(size / 1024 / 1024).toFixed(1)} MB`;
