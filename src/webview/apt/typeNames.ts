import type { Character } from '../../formats/apt/aptMovie';
import { l10n } from '../../core/l10n';

export const TYPE_NAMES: Record<Character['type'], string> = {
  movie: l10n.t('Movie'),
  shape: l10n.t('Shape'),
  editText: 'EditText',
  font: 'Font',
  button: l10n.t('Button'),
  sprite: l10n.t('Sprite'),
  image: l10n.t('Image'),
  morph: l10n.t('Morph'),
  text: l10n.t('Text'),
  placeholder: l10n.t({ message: 'Import', comment: 'an APT import' }),
  unknown: l10n.t('Unknown'),
};
