import type { Character } from '../../formats/apt/aptMovie';
import { movie } from './state';
import { resolve } from './resolve';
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

export const describeCharacter = (character: Character): string => {
  const source = movie();
  const exported = source.exports
    .filter((each) => each.character === character.id)
    .map((each) => each.name);
  const imported = source.imports.find(
    (each) => each.character === character.id,
  );
  const extra = exported.length
    ? exported.join(', ')
    : imported
      ? imported.movie +
        ':' +
        imported.name +
        (resolve(source, character.id) ? '' : l10n.t(' (unresolved)'))
      : character.type === 'editText'
        ? (character.variable ?? character.text ?? '')
        : '';

  return (
    '#' +
    character.id +
    ' ' +
    TYPE_NAMES[character.type] +
    (extra ? ' · ' + extra : '')
  );
};
