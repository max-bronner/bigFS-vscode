import { element } from '../shared/element';
import { $ } from './page';
import { revealFold } from './revealFold';
import { l10n } from '../../core/l10n';

export interface LookChip {
  title: string;
  value: string;
  fold: HTMLDetailsElement;
}

export const showLookChips = (chips: readonly LookChip[]): void => {
  $('lookChips').replaceChildren(
    ...chips.map(({ title, value, fold }) => {
      const chip = element('button', `${title} `, 'look-chip');

      chip.append(element('b', value));
      chip.title = l10n.t('{0}: {1}. Opens where it is set.', title, value);
      chip.onclick = () => revealFold(fold);
      return chip;
    }),
  );
};
