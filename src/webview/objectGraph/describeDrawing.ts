import { formatCount } from '../../core/messages';
import { l10n } from '../../core/l10n';

export interface DrawingCounts {
  nodes: number;
  wires: number;
  hiddenSounds: number;
  concepts: readonly string[];
  hasPorts: boolean;
}

export const describeDrawing = ({ nodes, wires, hiddenSounds, concepts, hasPorts }: DrawingCounts): string => {
  const hidden = hiddenSounds ? l10n.t(' ({0} hidden)', formatCount(hiddenSounds, l10n.t('sound'), l10n.t('sounds'))) : '';
  const only = concepts.length ? l10n.t(', only {0}', concepts.join(', ')) : '';
  const hint = hasPorts
    ? l10n.t('Drag a port to rewire; Shift-drag to select; drag the background to pan.')
    : l10n.t('Shift-drag to select; drag the background to pan.');
  const counts = l10n.t('{0}, {1}', formatCount(nodes, l10n.t('node'), l10n.t('nodes')), formatCount(wires, l10n.t('wire'), l10n.t('wires')));

  return `${counts}${hidden}${only}. ${hint}`;
};
