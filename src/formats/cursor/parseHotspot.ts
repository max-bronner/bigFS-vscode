import { l10n } from '../../core/l10n';
export const parseHotspot = (
  text: string,
  width: number,
  height: number,
): { x: number; y: number } | string => {
  const match = /^\s*(\d+)\s*[,\s]\s*(\d+)\s*$/.exec(text);

  if (!match) {
    return l10n.t('Type the hotspot as x,y in pixels, for example 4,2');
  }

  const x = Number(match[1]);
  const y = Number(match[2]);

  return x < width && y < height
    ? { x, y }
    : l10n.t('The hotspot must lie inside the {0}×{1} image', width, height);
};
