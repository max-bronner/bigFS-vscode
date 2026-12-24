import type { Character } from '../../formats/apt/aptMovie';
import { getPlacedNames } from './componentNames';
import { TYPE_NAMES } from './typeNames';
import { movie } from './state';
import { resolve } from './resolve';
import { l10n } from '../../core/l10n';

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
        : (getPlacedNames(source).get(character.id)?.join(', ') ?? '');

  return (
    '#' +
    character.id +
    ' ' +
    TYPE_NAMES[character.type] +
    (extra ? ' · ' + extra : '')
  );
};
